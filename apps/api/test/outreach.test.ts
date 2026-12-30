import { createDb } from "@job-agent/db";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { buildApp } from "../src/app.ts";
import type { Mailer } from "../src/mailer.ts";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://jobagent:jobagent@127.0.0.1:55432/jobagent_test";
const origin = "http://localhost:3000";
const db = createDb(url);
const run = Date.now().toString(36);
const users: string[] = [];
const send = vi.fn<Mailer["send"]>();
type Method = "PUT" | "GET" | "POST" | "PATCH" | "DELETE";
let app: Awaited<ReturnType<typeof buildApp>>;
let owner: Awaited<ReturnType<typeof signUp>>;
let other: typeof owner;
let n = 0;
let base: string;
let id: string;
let to: string;

async function signUp(name: string) {
  const res = await app.inject({ method: "POST", url: "/auth/register", headers: { origin }, payload: { email: `${name}-m${run}@example.com`, password: "correct horse battery", fullName: "Asha Rao" } });
  const cookies = { ja_session: res.cookies[0]!.value };
  users.push(res.json().id);
  const web = (method: Method, path: string, payload?: object) => app.inject({ method, url: path, remoteAddress: `10.0.${n >> 8}.${n & 255}`, headers: { origin }, cookies, ...(payload ? { payload } : {}) });
  const { token } = (await web("POST", "/auth/extension-tokens")).json();
  return { id: res.json().id as string, web, ext: (method: Method, path: string, payload?: object) => app.inject({ method, url: path, remoteAddress: `10.0.${n >> 8}.${n & 255}`, headers: { authorization: `Bearer ${token}` }, ...(payload ? { payload } : {}) }) };
}
async function application(user = owner, over: object = {}, data: object = {}) {
  const job = await db.job.create({ data: { ownerId: user.id, source: "MANUAL", dedupeKey: `m${run}-${n++}`, title: `Dev ${n}`, company: "Acme", url: "https://jobs.acme.example/a", ...over } });
  await db.userJob.create({ data: { userId: user.id, jobId: job.id, score: 50 } });
  return db.application.create({ data: { userId: user.id, jobId: job.id, ...data } });
}
const mail = (path = "") => `${base}/emails${path && `/${path}`}`;
const draft = async () => (await owner.web("GET", `${base}/outreach`)).json().emails[0];

beforeAll(async () => {
  app = await buildApp({ db, queue: { add: vi.fn().mockResolvedValue({}) }, mailer: { from: `u-m${run}@example.com`, send }, config: { databaseUrl: url, redisUrl: "", port: 0, webOrigin: origin, storageDir: "unused", cloudinaryUrl: "", trustedProxies: 0, cookieSecure: false } }, { logger: false });
  [owner, other] = [await signUp("u"), await signUp("o")];
});
beforeEach(async () => {
  send.mockReset().mockResolvedValue();
  to = `careers${n}@acme.example`;
  const created = await application(owner, {}, { contacts: [{ email: to, kind: "HIRING", source: "https://acme.example/careers" }] });
  id = created.id;
  base = `/applications/${id}`;
  await db.outreachEmail.create({ data: { userId: owner.id, applicationId: id, recipient: to, subject: "Hello", body: "Body" } });
});
afterAll(async () => {
  await db.application.deleteMany({ where: { userId: { in: users } } });
  await db.job.deleteMany({ where: { ownerId: { in: users } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await app?.close();
  await db.$disconnect();
});

test("sends the approved email once", async () => {
  const email = await draft();
  const results = await Promise.all([1, 2, 3].map(() => owner.web("POST", mail(`${email.id}/send`), { hash: email.hash })));
  expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409, 409]);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0]![0]).toMatchObject({ to, subject: "Hello", text: "Body", fromName: "Asha Rao" });
  expect((await owner.web("PATCH", mail(email.id), { subject: "x", body: "y" })).statusCode).toBe(409);
  expect((await owner.web("POST", mail(), { recipient: to })).statusCode).toBe(409);
});

test("an edit after review needs a new approval", async () => {
  const email = await draft();
  expect((await owner.web("PATCH", mail(email.id), { subject: "Hi\r\nBcc: a@b.co", body: "y" })).statusCode).toBe(400);
  const { hash } = (await owner.web("PATCH", mail(email.id), { subject: "New", body: "Text" })).json();
  expect((await owner.web("POST", mail(`${email.id}/send`), { hash: email.hash })).statusCode).toBe(409);
  expect(send).not.toHaveBeenCalled();
  expect((await owner.web("POST", mail(`${email.id}/send`), { hash })).statusCode).toBe(200);
});

test("only published addresses, and never a blocked one", async () => {
  expect((await owner.web("POST", mail(), { recipient: "guess@acme.example" })).statusCode).toBe(422);
  const email = await draft();
  expect((await owner.web("POST", `${base}/block`, { recipient: to })).statusCode).toBe(204);
  expect((await owner.web("GET", `${base}/outreach`)).json()).toMatchObject({ contacts: [], emails: [] });
  expect((await owner.web("POST", mail(), { recipient: to })).statusCode).toBe(409);
  expect((await owner.web("POST", mail(`${email.id}/send`), { hash: email.hash })).statusCode).toBe(404);
});

test("extension tokens, other users and other mailboxes cannot send", async () => {
  const email = await draft();
  expect((await owner.ext("POST", mail(`${email.id}/send`), { hash: email.hash })).statusCode).toBe(403);
  expect((await other.web("POST", mail(`${email.id}/send`), { hash: email.hash })).statusCode).toBe(404);
  const theirs = await application(other);
  const row = await db.outreachEmail.create({ data: { userId: other.id, applicationId: theirs.id, recipient: "a@acme.example", subject: "s", body: "b" } });
  const { emails, from } = (await other.web("GET", `/applications/${theirs.id}/outreach`)).json();
  expect(from).toBeNull();
  expect((await other.web("POST", `/applications/${theirs.id}/emails/${row.id}/send`, { hash: emails[0].hash })).statusCode).toBe(409);
  expect(send).not.toHaveBeenCalled();
});

test("a failed send is reported and stays with the user", async () => {
  send.mockRejectedValue(new Error("refused"));
  const email = await draft();
  expect((await owner.web("POST", mail(`${email.id}/send`), { hash: email.hash })).statusCode).toBe(422);
  expect(await draft()).toMatchObject({ status: "FAILED", error: expect.stringContaining("Sent folder") });
});

test("the same address is not written to twice in a month, and there is a daily limit", async () => {
  const again = await application(owner);
  const row = await db.outreachEmail.create({ data: { userId: owner.id, applicationId: again.id, recipient: to, subject: "s", body: "b" } });
  const email = await draft();
  await owner.web("POST", mail(`${email.id}/send`), { hash: email.hash });
  const hash = async () => (await owner.web("GET", `/applications/${again.id}/outreach`)).json().emails[0].hash;
  expect((await owner.web("POST", `/applications/${again.id}/emails/${row.id}/send`, { hash: await hash() })).json().error).toMatch(/30 days/);
  await db.outreachEmail.createMany({ data: Array.from({ length: 20 }, (_, i) => ({ userId: owner.id, applicationId: again.id, recipient: `x${i}@acme.example`, subject: "s", body: "b", status: "SENT" as const })) });
  await db.outreachEmail.update({ where: { id: row.id }, data: { recipient: "new@acme.example" } });
  expect((await owner.web("POST", `/applications/${again.id}/emails/${row.id}/send`, { hash: await hash() })).json().error).toMatch(/20 emails/);
});

test("lists applications by email, and sending one marks the job as applied", async () => {
  await db.outreachEmail.deleteMany({ where: { userId: owner.id } });
  const make = async (recipient: string, description: string, over = {}) => {
    const created = await application(owner, { description, ...over }, { contacts: [{ email: recipient, kind: "HIRING", source: "https://acme.example" }] });
    return { created, email: await db.outreachEmail.create({ data: { userId: owner.id, applicationId: created.id, recipient, subject: "Role", body: "Body" } }) };
  };
  const { created } = await make(`jobs${n}@acme.example`, `Send your CV to jobs${n}@acme.example`);
  await make(`team${n}@acme.example`, "No address in the advert");
  await make(`old${n}@acme.example`, `Send your CV to old${n}@acme.example`, { closedAt: new Date() });
  const gone = await make(`gone${n}@acme.example`, `Send your CV to gone${n}@acme.example`);
  await owner.web("POST", `/jobs/${gone.created.jobId}/dismiss`);

  expect((await owner.ext("GET", "/hunt/emails")).statusCode).toBe(403);
  expect((await other.web("GET", "/hunt/emails")).json()).toMatchObject({ emails: [], from: null });
  const list = (await owner.web("GET", "/hunt/emails")).json();
  expect(list).toMatchObject({ emails: [{ applicationId: created.id, score: 50, hasResume: false }], writing: 0, from: `u-m${run}@example.com`, sentToday: 0, limit: 20 });
  const [email] = list.emails;
  expect((await owner.web("POST", `/applications/${created.id}/emails/${email.id}/send`, { hash: email.hash })).statusCode).toBe(200);
  expect(send).toHaveBeenCalledTimes(1);
  expect(await db.application.findUnique({ where: { id: created.id }, include: { events: true } })).toMatchObject({ status: "APPLIED", appliedAt: expect.any(Date), followUpAt: expect.any(Date), events: [{ toStatus: "APPLIED" }] });
  expect((await owner.web("GET", "/hunt/emails")).json()).toMatchObject({ emails: [], sentToday: 1 });
});

test("applying sets a follow-up in a week unless a date was chosen", async () => {
  const days = (value: string) => Math.round((Date.parse(value) - Date.now()) / 86_400_000);
  expect(days((await owner.web("PATCH", base, { status: "APPLIED" })).json().followUpAt)).toBe(7);
  const chosen = await application(owner, {}, { followUpAt: new Date(Date.now() + 2 * 86_400_000) });
  expect(days((await owner.web("PATCH", `/applications/${chosen.id}`, { status: "APPLIED" })).json().followUpAt)).toBe(2);
});

test("filters jobs by country or city, and hides copies", async () => {
  await application(other, { title: "P", location: "Pune" }); await application(other, { title: "I", location: "Indianapolis, Indiana" }); await application(other, { title: "L", location: "London, UK" });
  const copy = await application(other, { title: "Copy", location: "Pune" });
  await db.userJob.updateMany({ where: { userId: other.id, jobId: copy.jobId }, data: { duplicateOf: copy.jobId } });
  const titles = async (location: string) => (await other.web("GET", `/jobs?location=${encodeURIComponent(location)}`)).json().items.map((j: { title: string }) => j.title).sort();
  expect([await titles("India"), await titles("London, Pune"), await titles("Tokyo")]).toEqual([["P"], ["L", "P"], []]);
});

test("the daily limit covers batch and single approvals, and one job is not applied to twice", async () => {
  const user = await signUp("l");
  await user.web("PATCH", "/profile", { phone: "9876543210" });
  const [a, b] = [await application(user, { title: "Same" }, { applyItem: { create: { userId: user.id, status: "READY" } } }), await application(user, { title: "Same", company: "Acme Ltd" }, { applyItem: { create: { userId: user.id, status: "READY" } } })];
  const items = async () => (await user.web("GET", "/hunt")).json().items.map((i: { applicationId: string; fingerprint: string }) => ({ applicationId: i.applicationId, fingerprint: i.fingerprint }));
  const all = await items();
  expect((await user.web("POST", "/hunt/approve", { items: all })).json().error).toMatch(/another advert/);
  const used = await db.job.findUniqueOrThrow({ where: { id: a.jobId } });
  for (let i = 0; i < 100; i++) {
    const job = await db.job.create({ data: { ownerId: user.id, source: "MANUAL", dedupeKey: `m${run}-l${i}`, title: `T${i}`, company: "C", url: used.url } });
    await db.application.create({ data: { userId: user.id, jobId: job.id, status: "APPLIED", appliedAt: new Date() } });
  }
  expect((await user.web("POST", "/hunt/approve", { items: all.filter((i: { applicationId: string }) => i.applicationId === b.id) })).json().error).toMatch(/100 jobs in 24 hours, and 0 are left/);
  await user.ext("PUT", `/applications/${a.id}/form`, { url: used.url, captcha: false, fields: [{ id: "n", label: "Full name", type: "text", required: true }] });
  const { planHash } = (await user.web("GET", `/applications/${a.id}/form`)).json();
  expect((await user.web("POST", `/applications/${a.id}/approve`, { planHash })).statusCode).toBe(409);
});
