import { randomUUID } from "node:crypto";
import { createQueue } from "@job-agent/core/queue";
import { startRun } from "@job-agent/core/runs";
import { createDb, type AgentType } from "@job-agent/db";
import type { Worker } from "bullmq";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { sendFollowUps } from "../src/tracker.ts";
import { createWorker } from "../src/worker.ts";

const db = createDb(process.env.TEST_DATABASE_URL ?? "postgresql://jobagent:jobagent@127.0.0.1:55432/jobagent_test");
const redisUrl = process.env.TEST_REDIS_URL ?? "redis://127.0.0.1:56379";
const queueName = `test-${randomUUID()}`;
const queue = createQueue(redisUrl, queueName);
let status = 200;
let calls: string[] = [];
let worker: Worker;
let userId: string;
let jobId: string;
let applicationId: string;

/** Answers each kind of request by its schema. */
const ai = { apiKey: "test", fetch: (async (_url, init) => {
  const { properties } = JSON.parse(String(init?.body)).response_format.json_schema.schema;
  const [kind, value] = "seniority" in properties
    ? ["analyze", { summary: "s", seniority: "MID", minYears: 2, skills: [{ name: "Go", aliases: [], required: true }, { name: "Kafka", aliases: [], required: true }], responsibilities: [], visaSponsorship: "NOT_STATED" }]
    : "education" in properties ? ["parse", { summary: "Dev", skills: ["Go"], experience: [], education: [], certifications: [], projects: [] }]
    : "subject" in properties ? ["email", { subject: "About the\nDev job", paragraphs: ["Hello,", "I use Go and led 40 people."] }]
    : "paragraphs" in properties ? ["letter", { paragraphs: ["Dear hiring team,", "I use Go."] }]
    : "toAsk" in properties ? ["interview", { questions: [], topics: [], toAsk: ["What is next?"] }]
    : "answers" in properties ? ["answers", { answers: [{ index: 0, supported: true, answer: "Because." }] }]
    : ["tailor", { summary: "Go dev", skills: ["Go"], experience: [] }];
  calls.push(kind as string);
  if (status !== 200) return Response.json({ error: { code: status, message: "x" } }, { status });
  return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(value) } }], usage: { prompt_tokens: 100, completion_tokens: 20 } });
}) as typeof fetch };

beforeAll(async () => {
  await queue.waitUntilReady();
  worker = createWorker({ db, queue, redisUrl, queueName, sources: {}, ai, loadPage: async (page) => ({ status: page.pathname === "/robots.txt" ? 404 : 200, body: "Write to careers@acme.example" }) });
  await worker.waitUntilReady();
  const user = await db.user.create({ data: {
    email: `${queueName}@example.com`, passwordHash: "x",
    profile: { create: { fullName: "T", skills: ["Go"], yearsExperience: 2 } },
    resumes: { create: { fileName: "r", mimeType: "x", sizeBytes: 1, sha256: "x", storageKey: queueName, text: "I am a Go developer", isPrimary: true } },
  } });
  userId = user.id;
  const job = await db.job.create({ data: { source: "MANUAL", ownerId: userId, dedupeKey: queueName, title: "Dev", company: "Acme", url: "https://acme.example", description: "Go and Kafka. ".repeat(20) } });
  jobId = job.id;
  await db.userJob.create({ data: { userId, jobId } });
  applicationId = (await db.application.create({ data: { userId, jobId } })).id;
});

afterAll(async () => {
  await worker?.close();
  await queue.obliterate({ force: true });
  await queue.close();
  if (userId) {
    await db.application.deleteMany({ where: { userId } });
    await db.job.deleteMany({ where: { ownerId: userId } });
    await db.user.delete({ where: { id: userId } });
  }
  await db.$disconnect();
});

async function run(agent: AgentType, input: Record<string, string>) {
  calls = [];
  const { id } = await startRun(db, queue, userId, agent, input);
  return vi.waitFor(async () => {
    const row = await db.agentRun.findUniqueOrThrow({ where: { id } });
    expect(["SUCCEEDED", "FAILED"]).toContain(row.status);
    return row;
  }, { timeout: 15_000, interval: 50 });
}

test("a rejected API key fails at once with a clear message", async () => {
  status = 401;
  const row = await run("ANALYZER", { jobId });
  status = 200;
  expect(row).toMatchObject({ status: "FAILED", error: "OpenRouter rejected the API key. Check OPENROUTER_API_KEY." });
  expect(calls).toEqual(["analyze"]);
});

test("analyzes a job once, scores it and records token use", async () => {
  expect(await run("ANALYZER", { jobId })).toMatchObject({ status: "SUCCEEDED", output: { scored: 1 }, inputTokens: 100, outputTokens: 20 });
  const row = await db.userJob.findUniqueOrThrow({ where: { userId_jobId: { userId, jobId } } });
  expect(row).toMatchObject({ score: 60, breakdown: { basis: "ANALYZED", missingSkills: ["Kafka"] } });
  await run("ANALYZER", { jobId });
  expect(calls).toEqual([]);
});

test("tailors a resume and numbers each version", async () => {
  expect(await run("RESUME", { applicationId })).toMatchObject({ status: "SUCCEEDED" });
  expect(calls).toEqual(["parse", "tailor"]);
  await run("RESUME", { applicationId });
  expect(calls).toEqual(["tailor"]);
  const documents = await db.document.findMany({ where: { applicationId, type: "RESUME" }, orderBy: { version: "asc" } });
  expect(documents.map((d) => d.version)).toEqual([1, 2]);
  expect(documents[0]!.report).toMatchObject({ before: 50, missing: ["Kafka"] });
});

test("writes a letter and drafts answers without replacing the user's own", async () => {
  expect(await run("APPLICATION", { applicationId, task: "LETTER" })).toMatchObject({ status: "SUCCEEDED" });
  await db.applicationAnswer.createMany({ data: [
    { applicationId, question: "Why?", answer: "" }, { applicationId, question: "Your gender?", answer: "" }, { applicationId, question: "Mine?", answer: "My own words" },
  ] });
  expect((await run("APPLICATION", { applicationId, task: "ANSWERS" })).output).toEqual({ answered: 1, needsUser: 1 });
  const answers = await db.applicationAnswer.findMany({ where: { applicationId } });
  expect(Object.fromEntries(answers.map((a) => [a.question, a.answer]))).toEqual({ "Why?": "Because.", "Your gender?": "", "Mine?": "My own words" });
});

test("sends each follow-up reminder once", async () => {
  await db.application.update({ where: { id: applicationId }, data: { followUpAt: new Date(Date.now() - 1000) } });
  await Promise.all([sendFollowUps(db), sendFollowUps(db)]);
  await sendFollowUps(db);
  expect(await db.notification.count({ where: { userId, type: "application.follow-up" } })).toBe(1);
});

test("finds a published address, drafts an email to it and to nothing else", async () => {
  expect(await run("APPLICATION", { applicationId, task: "CONTACTS", website: "https://acme.example" })).toMatchObject({ status: "SUCCEEDED", output: { found: 1 } });
  expect(await run("APPLICATION", { applicationId, task: "EMAIL", recipient: "careers@acme.example" })).toMatchObject({ status: "SUCCEEDED" });
  const [email, ...rest] = await db.outreachEmail.findMany({ where: { applicationId } });
  expect(rest).toEqual([]);
  expect(email).toMatchObject({ recipient: "careers@acme.example", status: "DRAFT", subject: "About the Dev job", warnings: [expect.stringContaining("40")] });
  expect(email!.body).toMatch(/I will not write again\.$/);
  expect(await run("APPLICATION", { applicationId, task: "EMAIL", recipient: "guess@acme.example" })).toMatchObject({ status: "FAILED" });
  expect(calls).toEqual([]);
});

test("prepares for an interview", async () => {
  expect((await run("APPLICATION", { applicationId, task: "INTERVIEW" })).status).toBe("SUCCEEDED");
  expect(await db.document.findFirst({ where: { applicationId, type: "INTERVIEW_PREP" } })).toMatchObject({ content: { toAsk: ["What is next?"] } });
});
