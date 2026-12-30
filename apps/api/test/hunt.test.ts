import { createDb } from "@job-agent/db";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { buildApp } from "../src/app.ts";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://jobagent:jobagent@127.0.0.1:55432/jobagent_test";
const origin = "http://localhost:3000";
const db = createDb(url);
const run = Date.now().toString(36);
const users: string[] = [];
let app: Awaited<ReturnType<typeof buildApp>>;
let user: Awaited<ReturnType<typeof signUp>>;
let other: typeof user;
let id: string;
let count = 0;
type Method = "GET" | "POST" | "PATCH" | "DELETE";

async function signUp(name: string) {
  const res = await app.inject({ method: "POST", url: "/auth/register", headers: { origin }, payload: { email: `${name}-h${run}@example.com`, password: "correct horse battery", fullName: "Asha Rao" } });
  const userId = res.json().id as string;
  users.push(userId);
  const cookies = { ja_session: res.cookies[0]!.value };
  const web = (method: Method, path: string, payload?: object) => app.inject({ method, url: path, headers: { origin }, cookies, ...(payload ? { payload } : {}) });
  const { token } = (await web("POST", "/auth/extension-tokens")).json();
  const ext = (method: Method, path: string, payload?: object) => app.inject({ method, url: path, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) });
  await web("PATCH", "/profile", { phone: "9876543210" });
  return { id: userId, web, ext };
}
async function addItem(over: object = {}) {
  const job = await db.job.create({ data: { ownerId: user.id, source: "MANUAL", dedupeKey: `h${run}-${count++}`, title: `Dev ${count}`, company: "Acme", url: "https://jobs.acme.example/apply", ...over } });
  await db.userJob.create({ data: { userId: user.id, jobId: job.id, score: 90 } });
  return (await db.application.create({ data: { userId: user.id, jobId: job.id, applyItem: { create: { userId: user.id, status: "READY" } } } })).id;
}
const shown = async (applicationId = id) => (await user.web("GET", "/hunt")).json().items.find((i: { applicationId: string }) => i.applicationId === applicationId);
const approve = async (who = user.web) => who("POST", "/hunt/approve", { items: [{ applicationId: id, fingerprint: (await shown()).fingerprint }] });
const form = (over: object = {}) => ({ url: "https://jobs.acme.example/apply", captcha: false, fields: [{ id: "a", label: "Full name", type: "text", required: true }, { id: "b", label: "Phone", type: "tel", required: true }], ...over });
const status = async () => (await db.applyItem.findUniqueOrThrow({ where: { applicationId: id } })).status;

beforeAll(async () => {
  app = await buildApp({ db, queue: { add: vi.fn().mockResolvedValue({}) }, config: { databaseUrl: url, redisUrl: "", port: 0, webOrigin: origin, storageDir: "unused", cloudinaryUrl: "", trustedProxies: 0, cookieSecure: false } }, { logger: false });
  [user, other] = [await signUp("u"), await signUp("o")];
});
beforeEach(async () => { id = await addItem(); });
afterAll(async () => {
  await db.application.deleteMany({ where: { userId: { in: users } } });
  await db.job.deleteMany({ where: { ownerId: { in: users } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await app?.close();
  await db.$disconnect();
});

test("submits an approved application exactly once and records the confirmation", async () => {
  expect((await user.ext("POST", `/hunt/queue/${id}/form`, form())).statusCode).toBe(403);
  expect((await approve()).statusCode).toBe(200);
  expect((await user.ext("GET", "/hunt/queue")).json()).toContainEqual({ applicationId: id, title: `Dev ${count}`, company: "Acme", formUrl: "https://jobs.acme.example/apply" });
  const plan = (await user.ext("POST", `/hunt/queue/${id}/form`, form())).json();
  expect(plan).toMatchObject({ maySubmit: true, missing: [] });
  expect(plan.plan.fields.map((f: { value: string }) => f.value)).toEqual(["Asha Rao", "9876543210"]);
  const results = await Promise.all([1, 2, 3].map(() => user.ext("POST", `/hunt/queue/${id}/submit`, { planHash: plan.planHash })));
  expect(results.map((r) => r.statusCode).sort()).toEqual([200, 403, 403]);
  expect((await approve()).statusCode).toBe(409);
  expect((await user.ext("POST", `/applications/${id}/confirm`, {})).statusCode).toBe(200);
  expect(await shown()).toMatchObject({ applied: true });
  expect((await user.ext("POST", `/hunt/queue/${id}/needs-user`, { detail: "late" })).statusCode).toBe(200);
  expect(await status()).toBe("SUBMITTED");
});

test("extension tokens and other users cannot approve or see anything", async () => {
  expect((await approve(user.ext)).statusCode).toBe(403);
  expect((await user.ext("GET", "/hunt")).statusCode).toBe(403);
  expect((await approve(other.web)).statusCode).toBe(404);
  await approve();
  expect((await other.ext("GET", "/hunt/queue")).json()).toEqual([]);
  expect((await other.ext("POST", `/hunt/queue/${id}/form`, form())).statusCode).toBe(404);
  expect((await other.web("DELETE", `/hunt/items/${id}`)).statusCode).toBe(404);
});

test("a change after approval blocks the submission", async () => {
  await approve();
  const { planHash } = (await user.ext("POST", `/hunt/queue/${id}/form`, form())).json();
  await user.web("PATCH", "/profile", { phone: "1112223334" });
  expect((await user.ext("POST", `/hunt/queue/${id}/submit`, { planHash })).statusCode).toBe(409);
  await user.web("PATCH", "/profile", { phone: "9876543210" });
  // A value typed into the plan was not part of the batch approval.
  const edited = (await user.web("PATCH", `/applications/${id}/form`, { values: { a: "Someone Else" } })).json();
  expect((await user.ext("POST", `/hunt/queue/${id}/submit`, { planHash: edited.planHash })).statusCode).toBe(409);
  expect(await status()).toBe("WORKING");
});

test("open questions are answered in the background, and the approval covers those answers", async () => {
  await approve();
  const fields = [...form().fields, { id: "c", label: "Why us?", type: "textarea", required: true }, { id: "d", label: "Your gender", type: "text", required: false }];
  const send = async () => (await user.ext("POST", `/hunt/queue/${id}/form`, form({ fields }))).json();
  expect(await send()).toMatchObject({ writing: true, maySubmit: false });
  expect(await send()).toMatchObject({ writing: true });
  expect(await db.agentRun.count({ where: { userId: user.id, input: { path: ["applicationId"], equals: id } } })).toBe(1);
  expect((await db.applicationAnswer.findMany({ where: { applicationId: id } })).map((a) => a.question)).toEqual(["Why us?"]);

  await db.applicationAnswer.updateMany({ where: { applicationId: id }, data: { answer: "Because of Go." } });
  await db.agentRun.updateMany({ where: { userId: user.id }, data: { status: "SUCCEEDED" } });
  const ready = await send();
  expect(ready).toMatchObject({ writing: false, maySubmit: true, missing: [] });
  // An answer that changes after the form was filled in is not what was approved.
  await db.applicationAnswer.updateMany({ where: { applicationId: id }, data: { answer: "Changed" } });
  expect((await user.ext("POST", `/hunt/queue/${id}/submit`, { planHash: ready.planHash })).statusCode).toBe(409);
  await db.applicationAnswer.updateMany({ where: { applicationId: id }, data: { answer: "Because of Go." } });
  expect((await user.ext("POST", `/hunt/queue/${id}/submit`, { planHash: ready.planHash })).statusCode).toBe(200);
});

test("a form is still filled in when no answer could be written", async () => {
  await approve();
  const send = async () => (await user.ext("POST", `/hunt/queue/${id}/form`, form({ captcha: true, fields: [{ id: "a", label: "Why us?", type: "textarea", required: false }] }))).json();
  await send();
  await db.agentRun.updateMany({ where: { userId: user.id }, data: { status: "FAILED" } });
  expect(await send()).toMatchObject({ writing: false, maySubmit: false, unanswered: ["Why us?"] });
});

test("missing answers, CAPTCHAs and other sites are left to the user", async () => {
  await approve();
  const send = (over: object) => user.ext("POST", `/hunt/queue/${id}/form`, form(over));
  const missing = (await send({ fields: [{ id: "a", label: "Why us?", type: "textarea", required: true }] })).json();
  expect(missing).toMatchObject({ maySubmit: false, missing: ["Why us?"] });
  expect((await user.ext("POST", `/hunt/queue/${id}/submit`, { planHash: missing.planHash })).statusCode).toBe(409);
  const captcha = (await send({ captcha: true })).json();
  expect(captcha.maySubmit).toBe(false);
  expect((await user.ext("POST", `/hunt/queue/${id}/submit`, { planHash: captcha.planHash })).statusCode).toBe(409);
  expect((await send({ url: "https://elsewhere.example/apply" })).statusCode).toBe(409);
});

test("an expired approval is worth nothing", async () => {
  await approve();
  await db.applyItem.update({ where: { applicationId: id }, data: { expiresAt: new Date(Date.now() - 1000) } });
  expect((await user.ext("GET", "/hunt/queue")).json()).not.toContainEqual(expect.objectContaining({ applicationId: id }));
  expect((await user.ext("POST", `/hunt/queue/${id}/form`, form())).statusCode).toBe(403);
  expect(await shown()).toMatchObject({ status: "READY", detail: expect.stringContaining("ran out") });
});

test("jobs on sites that forbid assistants cannot be approved", async () => {
  id = await addItem({ url: "https://www.linkedin.com/jobs/view/123456" });
  expect(await shown()).toMatchObject({ formUrl: null });
  expect((await approve()).statusCode).toBe(422);
});

test("starting needs a resume, and keeps the titles already in the profile", async () => {
  expect((await user.web("POST", "/hunt", { role: "Full stack developer" })).statusCode).toBe(409);
  await db.resume.create({ data: { userId: user.id, fileName: "r", mimeType: "x", sizeBytes: 1, sha256: "x", storageKey: `h${run}`, text: "Go", isPrimary: true } });
  await user.web("PATCH", "/profile", { desiredTitles: ["Tech lead"] });
  // The stored file does not exist here, but its digest is enough for the fingerprint.
  const res = await user.web("POST", "/hunt", { role: "Full stack developer", location: "Pune, Remote" });
  expect(res.statusCode, res.body).toBe(202);
  expect((await user.web("GET", "/profile")).json()).toMatchObject({ desiredTitles: ["Full stack developer", "Tech lead"], desiredLocations: ["Pune"] });
});

test("the extension learns about the latest daily search of its own user", async () => {
  expect((await user.ext("GET", "/hunt/morning")).json()).toEqual({ runId: null, prepared: 0 });
  const { id: runId } = await db.agentRun.create({ data: { userId: user.id, agent: "FINDER", status: "SUCCEEDED", input: { hunt: "DAILY" }, output: { prepared: 7 } } });
  expect((await user.ext("GET", "/hunt/morning")).json()).toEqual({ runId, prepared: 7 });
  expect((await other.ext("GET", "/hunt/morning")).json()).toEqual({ runId: null, prepared: 0 });
});

test("removing a job hides it and deletes the draft", async () => {
  expect((await user.web("DELETE", `/hunt/items/${id}`)).statusCode).toBe(204);
  expect(await db.application.findUnique({ where: { id } })).toBeNull();
});
