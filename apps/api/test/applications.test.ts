import { createDb } from "@job-agent/db";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { buildApp } from "../src/app.ts";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://jobagent:jobagent@127.0.0.1:55432/jobagent_test";
const origin = "http://localhost:3000";
const db = createDb(url);
const run = Date.now().toString(36);
let app: Awaited<ReturnType<typeof buildApp>>;
let alice: User;
let bob: User;
type User = Awaited<ReturnType<typeof signUp>>;

async function signUp(name: string) {
  const res = await app.inject({ method: "POST", url: "/auth/register", headers: { origin }, payload: { email: `${name}-a${run}@example.com`, password: "correct horse battery", fullName: name } });
  const cookies = { ja_session: res.cookies[0]!.value };
  const send = (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, payload?: object) =>
    app.inject({ method, url: path, headers: { origin }, cookies, ...(payload ? { payload } : {}) });
  return { id: res.json().id as string, send };
}
async function apply(user: User, n: number) {
  const job = (await user.send("POST", "/jobs", { url: `https://acme.example/${n}`, title: "Dev", company: "Acme" })).json();
  return { jobId: job.id as string, id: (await user.send("POST", "/applications", { jobId: job.id })).json().id as string };
}

beforeAll(async () => {
  app = await buildApp({ db, queue: { add: vi.fn().mockResolvedValue({}) }, config: { databaseUrl: url, redisUrl: "", port: 0, webOrigin: origin, storageDir: "unused", cloudinaryUrl: "", trustedProxies: 0, cookieSecure: false } }, { logger: false });
  [alice, bob] = [await signUp("alice"), await signUp("bob")];
});
afterAll(async () => {
  const userId = { in: [alice?.id, bob?.id].filter(Boolean) };
  await db.application.deleteMany({ where: { userId } });
  await db.job.deleteMany({ where: { ownerId: userId } });
  await db.user.deleteMany({ where: { id: userId } });
  await app?.close();
  await db.$disconnect();
});

test("tracks status changes with a history", async () => {
  const { id, jobId } = await apply(alice, 1);
  expect((await alice.send("POST", "/applications", { jobId })).json().id).toBe(id);
  await alice.send("PATCH", `/applications/${id}`, { status: "APPLIED", note: "Sent" });
  const { appliedAt } = (await alice.send("PATCH", `/applications/${id}`, { status: "INTERVIEW" })).json();
  expect(appliedAt).not.toBeNull();
  await alice.send("PATCH", `/applications/${id}`, { status: "INTERVIEW", notes: "Call at 3" });
  const full = (await alice.send("GET", `/applications/${id}`)).json();
  expect(full).toMatchObject({ status: "INTERVIEW", notes: "Call at 3", appliedAt });
  expect(full.events.map((e: { toStatus: string }) => e.toStatus)).toEqual(["SAVED", "APPLIED", "INTERVIEW"]);
  expect((await alice.send("PATCH", `/applications/${id}`, { status: "HIRED" })).statusCode).toBe(400);
});

test("counts replies and applications per week", async () => {
  const data = (await alice.send("GET", "/analytics")).json();
  expect(data).toMatchObject({ applied: 1, responseRate: 100, status: { INTERVIEW: 1, OFFER: 0 } });
  expect(data.weekly).toHaveLength(12);
  expect(data.weekly[11].count).toBe(1);
});

test("keeps applications, answers and documents private", async () => {
  const { id, jobId } = await apply(alice, 2);
  await alice.send("POST", `/applications/${id}/questions`, { questions: ["Why us?", "Your gender?"] });
  const { answers } = (await alice.send("GET", `/applications/${id}`)).json();
  expect(answers.map((a: { needsUser: boolean }) => a.needsUser).sort()).toEqual([false, true]);
  const document = await db.document.create({ data: { applicationId: id, type: "COVER_LETTER", version: 1, content: { paragraphs: ["Hello"] } } });
  const docx = `/applications/${id}/documents/${document.id}/docx`;
  for (const [method, path, body] of [
    ["GET", `/applications/${id}`], ["PATCH", `/applications/${id}`, { status: "OFFER" }], ["DELETE", `/applications/${id}`], ["GET", docx],
    ["PUT", `/applications/${id}/answers/${answers[0].id}`, { answer: "x" }], ["POST", `/applications/${id}/resume`], ["POST", "/applications", { jobId }],
  ] as const) expect((await bob.send(method, path, body)).statusCode, `${method} ${path}`).toBe(404);
  // A document id from another user's application does not work through one's own.
  const own = await apply(bob, 2);
  expect((await bob.send("GET", `/applications/${own.id}/documents/${document.id}/docx`)).statusCode).toBe(404);
  const file = await alice.send("GET", docx);
  expect(file.statusCode).toBe(200);
  expect(file.rawPayload.subarray(0, 2).toString()).toBe("PK");
});

test("marks notifications read for their owner only", async () => {
  await db.notification.create({ data: { userId: alice.id, type: "t", title: "Hi" } });
  await bob.send("POST", "/notifications/read");
  expect((await alice.send("GET", "/notifications")).json().unread).toBe(1);
  await alice.send("POST", "/notifications/read");
  expect((await alice.send("GET", "/notifications")).json().unread).toBe(0);
});
