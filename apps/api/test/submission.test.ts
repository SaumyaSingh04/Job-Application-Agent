import { randomUUID } from "node:crypto";
import { createDb } from "@job-agent/db";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { buildApp } from "../src/app.ts";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://jobagent:jobagent@127.0.0.1:55432/jobagent_test";
const origin = "http://localhost:3000";
const db = createDb(url);
const run = Date.now().toString(36);
let app: Awaited<ReturnType<typeof buildApp>>;
let user: Awaited<ReturnType<typeof signUp>>;
let other: typeof user;
let base: string;
let id: string;
const users: string[] = [];

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
async function signUp(name: string) {
  const res = await app.inject({ method: "POST", url: "/auth/register", headers: { origin }, payload: { email: `${name}-s${run}@example.com`, password: "correct horse battery", fullName: "Asha Rao" } });
  users.push(res.json().id);
  const cookies = { ja_session: res.cookies[0]!.value };
  const web = (method: Method, path: string, payload?: object) => app.inject({ method, url: path, headers: { origin }, cookies, ...(payload ? { payload } : {}) });
  const { token } = (await web("POST", "/auth/extension-tokens")).json();
  const ext = (method: Method, path: string, payload?: object) =>
    app.inject({ method, url: path, headers: { authorization: `Bearer ${token}`, origin: "chrome-extension://abc" }, ...(payload ? { payload } : {}) });
  return { id: res.json().id as string, web, ext, token: token as string };
}

const form = (over: object = {}) => ({
  url: "https://boards.greenhouse.io/acme/jobs/1", captcha: false,
  fields: [{ id: "first", label: "First name", type: "text", required: true }, { id: "why", label: "Why?", type: "textarea", required: true }], ...over,
});
/** Detects a form, completes it and returns the hash the user would see. */
async function ready(over: object = {}) {
  await user.ext("PUT", `${base}/form`, form(over));
  const res = await user.web("PATCH", `${base}/form`, { values: { why: "Because" } });
  expect(res.statusCode, res.body).toBe(200);
  return res.json().planHash as string;
}

beforeAll(async () => {
  app = await buildApp({ db, queue: { add: vi.fn().mockResolvedValue({}) }, config: { databaseUrl: url, redisUrl: "", port: 0, webOrigin: origin, storageDir: "unused", cloudinaryUrl: "", trustedProxies: 0, cookieSecure: false } }, { logger: false });
  [user, other] = [await signUp("u"), await signUp("o")];
});
beforeEach(async () => {
  const res = await user.ext("POST", "/applications/from-page", { url: `https://boards.greenhouse.io/acme/jobs/${randomUUID()}`, title: "Dev", company: "Acme" });
  expect(res.statusCode, res.body).toBe(200);
  id = res.json().id;
  base = `/applications/${id}`;
});
afterAll(async () => {
  await db.application.deleteMany({ where: { userId: { in: users } } });
  await db.job.deleteMany({ where: { ownerId: { in: users } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await app?.close();
  await db.$disconnect();
});

test("submits once after approval and never twice", async () => {
  const planHash = await ready();
  expect((await user.ext("POST", `${base}/submit`, { planHash })).statusCode).toBe(403);
  expect((await user.web("POST", `${base}/approve`, { planHash })).statusCode).toBe(200);
  const results = await Promise.all([1, 2, 3].map(() => user.ext("POST", `${base}/submit`, { planHash })));
  expect(results.map((r) => r.statusCode).sort()).toEqual([200, 403, 403]);
  const log = await db.auditLog.findMany({ where: { userId: user.id }, orderBy: { createdAt: "asc" } });
  expect(log.map((l) => l.action)).toEqual(["submission.approved", "submission.started"]);
});

test("an extension token cannot approve or edit", async () => {
  const planHash = await ready();
  expect((await user.ext("POST", `${base}/approve`, { planHash })).statusCode).toBe(403);
  expect((await user.ext("PATCH", `${base}/form`, { values: { why: "x" } })).statusCode).toBe(403);
  expect((await user.ext("GET", "/profile")).statusCode).toBe(403);
  expect((await user.ext("POST", "/auth/extension-tokens")).statusCode).toBe(403);
});

test("any change after approval cancels it", async () => {
  const planHash = await ready();
  await user.web("POST", `${base}/approve`, { planHash });
  await user.web("PATCH", `${base}/form`, { values: { why: "Changed" } });
  expect((await user.ext("POST", `${base}/submit`, { planHash })).statusCode).toBe(409);
  const changed = (await user.ext("GET", `${base}/form`)).json().planHash;
  expect((await user.ext("POST", `${base}/submit`, { planHash: changed })).statusCode).toBe(403);
});

test("editing an attached document after approval cancels it", async () => {
  const letter = await db.document.create({ data: { applicationId: id, type: "COVER_LETTER", version: 1, content: { paragraphs: ["One"] } } });
  const planHash = await ready({ fields: [...form().fields, { id: "letter", label: "Cover letter", type: "file", required: true }] });
  await user.web("POST", `${base}/approve`, { planHash });
  await user.web("PUT", `${base}/documents/${letter.id}`, { paragraphs: ["Two"] });
  expect((await user.ext("POST", `${base}/submit`, { planHash })).statusCode).toBe(409);
});

test("rejects expired approvals, stale reviews, incomplete forms and CAPTCHA pages", async () => {
  await user.ext("PUT", `${base}/form`, form());
  const incomplete = (await user.web("GET", `${base}/form`)).json();
  expect(incomplete.missing).toEqual(["Why?"]);
  expect((await user.web("POST", `${base}/approve`, { planHash: incomplete.planHash })).statusCode).toBe(422);
  const planHash = await ready();
  expect((await user.web("POST", `${base}/approve`, { planHash: incomplete.planHash })).statusCode).toBe(409);
  await user.web("POST", `${base}/approve`, { planHash });
  await db.submissionApproval.updateMany({ where: { applicationId: id }, data: { expiresAt: new Date(0) } });
  expect((await user.ext("POST", `${base}/submit`, { planHash })).statusCode).toBe(403);
  const captcha = await ready({ captcha: true });
  await user.web("POST", `${base}/approve`, { planHash: captcha });
  expect((await user.ext("POST", `${base}/submit`, { planHash: captcha })).statusCode).toBe(409);
});

test("keeps forms and files private to their owner", async () => {
  const planHash = await ready();
  await user.web("POST", `${base}/approve`, { planHash });
  expect((await other.ext("GET", `${base}/form`)).statusCode).toBe(404);
  expect((await other.ext("POST", `${base}/submit`, { planHash })).statusCode).toBe(404);
  const foreign = await db.resume.create({ data: { userId: other.id, fileName: "x", mimeType: "x", sizeBytes: 1, sha256: "x", storageKey: randomUUID(), text: "x" } });
  await user.ext("PUT", `${base}/form`, form({ fields: [{ id: "cv", label: "Resume", type: "file", required: true }] }));
  expect((await user.web("PATCH", `${base}/form`, { values: { cv: `resume:${foreign.id}` } })).statusCode).toBe(409);
});

test("refuses platforms that ban assistants", async () => {
  const res = await user.ext("POST", "/applications/from-page", { url: "https://www.linkedin.com/jobs/view/1/", title: "Dev", company: "Acme" });
  expect(res.statusCode).toBe(403);
});

test("a revoked extension token stops working", async () => {
  for (const { id: tokenId } of (await other.web("GET", "/auth/extension-tokens")).json()) await other.web("DELETE", `/auth/extension-tokens/${tokenId}`);
  expect((await other.ext("GET", `${base}/form`)).statusCode).toBe(401);
});
