import { randomUUID } from "node:crypto";
import { createQueue } from "@job-agent/core/queue";
import { startRun } from "@job-agent/core/runs";
import { createDb } from "@job-agent/db";
import type { Worker } from "bullmq";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { sweepHunts } from "../src/hunt.ts";
import { createWorker } from "../src/worker.ts";

const db = createDb(process.env.TEST_DATABASE_URL ?? "postgresql://jobagent:jobagent@127.0.0.1:55432/jobagent_test");
const redisUrl = process.env.TEST_REDIS_URL ?? "redis://127.0.0.1:56379";
const queueName = `test-${randomUUID()}`;
const queue = createQueue(redisUrl, queueName);
const board = `h${Date.now().toString(36)}`;
let aiStatus = 200;
let ids = [1, 2, 3];
/** Posts in the hiring thread, which is down until a test needs it. */
let posts: { id: number; created_at: string; text: string }[] = [];
let worker: Worker;
let userId: string;

/** Only the test's own board answers. All the others are down, which must not stop the search. */
const sourceFetch = (async (url) => (posts.length && String(url).includes("hn.algolia.com")
  ? Response.json({ hits: [{ objectID: "1", title: "Ask HN: Who is hiring? (January 2027)" }], children: posts })
  : String(url).includes(board)
  ? Response.json({ jobs: ids.map((id) => ({ id, title: id === 3 ? "Accountant" : `Full Stack Engineer ${id}`, absolute_url: `https://acme.example/${id}`, location: { name: "Pune" }, content: (id === 2 ? "Another language here. " : "We use Go every day. ").repeat(10) })) })
  : new Response("{}", { status: 500 }))) as typeof fetch;
const ai = { apiKey: "test", fetch: (async (_url, init) => {
  if (aiStatus !== 200) return Response.json({ error: { code: aiStatus, message: "x" } }, { status: aiStatus });
  const { properties } = JSON.parse(String(init?.body)).response_format.json_schema.schema;
  const value = "phone" in properties ? { headline: "Dev", phone: "9876543210", location: "Pune", linkedin: "", github: "", portfolio: "", skills: ["Go"], yearsExperience: 3 }
    : "seniority" in properties ? { summary: "s", seniority: "MID", minYears: 2, skills: [{ name: "Go", aliases: [], required: true }], responsibilities: [], visaSponsorship: "NOT_STATED" }
    : "education" in properties ? { summary: "Dev", skills: ["Go"], experience: [], education: [], certifications: [], projects: [] }
    : "subject" in properties ? { subject: "Full stack role", paragraphs: ["Hello,", "I use Go."] }
    : "paragraphs" in properties ? { paragraphs: ["Dear hiring team,", "I use Go."] } : { summary: "Go dev", skills: ["Go"], experience: [] };
  return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(value) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
}) as typeof fetch };

beforeAll(async () => {
  await queue.waitUntilReady();
  worker = createWorker({ db, queue, redisUrl, queueName, sources: { fetch: sourceFetch }, ai });
  await worker.waitUntilReady();
  userId = (await db.user.create({ data: {
    email: `${queueName}@example.com`, passwordHash: "x", profile: { create: { fullName: "T", desiredTitles: ["Full stack developer"] } },
    hunt: { create: { role: "Full stack developer", location: "Pune", count: 1, tailor: true } },
    searches: { create: { name: "s", source: "GREENHOUSE", board } },
    resumes: { create: { fileName: "r", mimeType: "x", sizeBytes: 1, sha256: "x", storageKey: queueName, text: "Go developer, Pune, 9876543210", isPrimary: true } },
  } })).id;
});
afterAll(async () => {
  await worker?.close();
  await queue.obliterate({ force: true });
  await queue.close();
  if (userId) { await db.application.deleteMany({ where: { userId } }); await db.user.delete({ where: { id: userId } }); }
  await db.job.deleteMany({ where: { OR: [{ dedupeKey: { startsWith: `GREENHOUSE:${board}` } }, { dedupeKey: { startsWith: "HACKERNEWS:" }, company: { startsWith: board } }] } });
  await db.$disconnect();
});

const hunt = async (mode: "GO" | "DAILY") => {
  const { id } = await startRun(db, queue, userId, "FINDER", { hunt: mode });
  return vi.waitFor(async () => {
    const row = await db.agentRun.findUniqueOrThrow({ where: { id } });
    expect(["SUCCEEDED", "FAILED"]).toContain(row.status);
    expect(await db.applyItem.count({ where: { userId, status: "PREPARING" } })).toBe(0);
    return row;
  }, { timeout: 20_000, interval: 50 });
};
const items = () => db.applyItem.findMany({ where: { userId }, include: { application: { include: { documents: true, job: true } } }, orderBy: { createdAt: "asc" } });

test("fills the profile, finds jobs and prepares the best one", async () => {
  const run = await hunt("GO");
  expect(run, run.error ?? "").toMatchObject({ status: "SUCCEEDED", output: { found: 2, prepared: 1, searched: 1, note: "" } });
  expect(await db.profile.findUnique({ where: { userId } })).toMatchObject({ fullName: "T", phone: "9876543210", skills: ["Go"], yearsExperience: 3 });
  const [item] = await items();
  expect(item).toMatchObject({ status: "READY", detail: "", fingerprint: null, application: { status: "SAVED", job: { title: "Full Stack Engineer 1" } } });
  expect(item!.application.documents.map((d) => d.type).sort()).toEqual(["COVER_LETTER", "RESUME"]);
});

test("a second search moves on to the next job, which stays usable when AI fails", async () => {
  aiStatus = 402;
  expect((await hunt("GO")).output).toMatchObject({ prepared: 1 });
  const all = await items();
  expect(all).toHaveLength(2);
  expect(all[1]).toMatchObject({ status: "READY", detail: expect.stringContaining("Not everything could be written"), application: { documents: [] } });
  aiStatus = 200;
});

test("without tailoring, jobs are ready at once and no AI is used", async () => {
  ids = [1, 2, 3, 4];
  await db.hunt.update({ where: { userId }, data: { tailor: false, count: 40 } });
  const before = (await items()).length;
  const run = await hunt("GO");
  expect(run).toMatchObject({ status: "SUCCEEDED", inputTokens: 0 });
  const all = await items();
  expect(all.length).toBeGreaterThan(before);
  expect(all.filter((i) => i.status !== "READY")).toEqual([]);
});

test("the daily search adds new jobs to review, tells the user once and approves nothing", async () => {
  await db.agentRun.deleteMany({ where: { userId } });
  const before = (await items()).length;
  ids = [1, 2, 3, 4, 5];
  expect((await hunt("DAILY")).output).toMatchObject({ prepared: 1 });
  expect((await hunt("DAILY")).output).toMatchObject({ prepared: 0 });
  const all = await items();
  expect(all).toHaveLength(before + 1);
  expect(all.every((i) => i.status === "READY" && !i.fingerprint)).toBe(true);
  expect((await db.notification.findMany({ where: { userId, type: "hunt.matches" } })).map((n) => n.title)).toEqual(["1 new job is ready to apply to"]);
});

test("writes one application for each good job that asks for an email, and sends nothing", async () => {
  await db.notification.deleteMany({ where: { userId } });
  await db.hunt.update({ where: { userId }, data: { location: "Pune, Remote" } });
  const post = (n: number, name: string, apply: string) => ({ id: Date.now() + n, created_at: new Date().toISOString(), text: `${board}${name} | Full Stack Engineer | REMOTE (India) | Full-time<p>${"We use Go every day. ".repeat(10)}<p>${apply}` });
  posts = [post(1, "One", "To apply, send your resume to jobs@one.example"), post(2, "Two", "Need an accommodation to apply? Email hr@two.example"), post(3, "Three", "Apply: https://three.example")];
  expect((await hunt("DAILY")).output).toMatchObject({ emails: 1 });
  const drafts = () => db.outreachEmail.findMany({ where: { userId }, include: { application: true } });
  await vi.waitFor(async () => expect(await drafts()).toHaveLength(1), { timeout: 15_000, interval: 50 });
  const [draft] = await drafts();
  expect(draft).toMatchObject({ recipient: "jobs@one.example", status: "DRAFT", sentAt: null, application: { status: "SAVED" } });
  expect(draft!.body).not.toContain("not write again");
  expect((await hunt("DAILY")).output).toMatchObject({ emails: 0 });
  // One message for the search, and none for each draft.
  expect((await db.notification.findMany({ where: { userId } })).map((n) => n.title)).toEqual(["1 new job is ready to apply to"]);
  posts = [];
});

test("the daily search is due once a day, from seven in the morning", async () => {
  await db.agentRun.deleteMany({ where: { userId } });
  const at = (day: number, hour: number) => new Date(2027, 0, day, hour);
  const due = async (now: Date) => {
    await sweepHunts(db, { add: vi.fn().mockResolvedValue({}) }, now);
    return (await db.agentRun.deleteMany({ where: { userId, agent: "FINDER" } })).count;
  };
  await db.hunt.update({ where: { userId }, data: { daily: true, lastRunAt: at(4, 9) } });
  expect(await due(at(4, 20))).toBe(0);
  expect(await due(at(5, 6))).toBe(0);
  expect(await due(at(5, 7))).toBe(1);
  await db.hunt.update({ where: { userId }, data: { daily: false } });
  expect(await due(at(6, 12))).toBe(0);
});
