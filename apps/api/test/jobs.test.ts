import { createDb } from "@job-agent/db";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { buildApp } from "../src/app.ts";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://jobagent:jobagent@127.0.0.1:55432/jobagent_test";
const origin = "http://localhost:3000";
const db = createDb(url);
const run = Date.now().toString(36);
const add = vi.fn();
let app: Awaited<ReturnType<typeof buildApp>>;
let a: Client;
let b: Client;
let n = 0;

class Client {
  constructor(readonly id: string, private readonly session: string) {}
  send(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, payload?: object | Buffer, headers = {}) {
    return app.inject({ method, url: path, headers: { origin, ...headers }, cookies: { ja_session: this.session }, ...(payload ? { payload } : {}) });
  }
}

beforeAll(async () => {
  app = await buildApp({
    db, queue: { add },
    config: { databaseUrl: url, redisUrl: "", port: 0, webOrigin: origin, storageDir: "unused", cloudinaryUrl: "", trustedProxies: 0, cookieSecure: false },
  }, { logger: false });
});
beforeEach(async () => {
  add.mockReset().mockResolvedValue({});
  [a, b] = [await signUp(), await signUp()];
});
afterAll(async () => {
  const mine = { email: { endsWith: `j${run}@example.com` } };
  const users = await db.user.findMany({ where: mine });
  await db.job.deleteMany({ where: { ownerId: { in: users.map((u) => u.id) } } });
  await db.user.deleteMany({ where: mine });
  await app?.close();
  await db.$disconnect();
});

async function signUp() {
  const res = await app.inject({
    method: "POST", url: "/auth/register", headers: { origin }, remoteAddress: `10.9.0.${++n}`,
    payload: { email: `${n}j${run}@example.com`, password: "correct horse battery", fullName: "T" },
  });
  return new Client(res.json().id, res.cookies[0]!.value);
}

const manual = { url: "https://www.linkedin.com/jobs/view/77?x=1", title: "Data Engineer", company: "Acme" };

test("saves a manual job once and hides it from other users", async () => {
  const created = await a.send("POST", "/jobs", manual);
  expect(created.statusCode, created.body).toBe(201);
  const { id } = created.json();
  expect((await a.send("POST", "/jobs", manual)).json()).toEqual({ id, created: false });
  expect((await a.send("GET", `/jobs/${id}`)).json()).toMatchObject({ platform: "LINKEDIN", url: "https://www.linkedin.com/jobs/view/77/" });
  expect((await b.send("GET", `/jobs/${id}`)).statusCode).toBe(404);
  expect((await b.send("PATCH", `/jobs/${id}`, { title: "x" })).statusCode).toBe(404);
  expect((await b.send("GET", "/jobs")).json().total).toBe(0);
  expect((await b.send("POST", "/jobs", manual)).json().id).not.toBe(id);
  expect(add.mock.calls.map(([agent]) => agent)).toEqual(["MATCHER", "MATCHER"]);
});

test("filters, sorts, edits and dismisses jobs", async () => {
  const ids: string[] = [];
  for (const [i, title] of ["Data Engineer", "Chef", "Data Analyst"].entries()) {
    ids.push((await a.send("POST", "/jobs", { ...manual, url: `https://acme.example/${i}`, title })).json().id);
  }
  await db.userJob.update({ where: { userId_jobId: { userId: a.id, jobId: ids[0]! } }, data: { score: 80 } });
  const titles = async (query: string) => (await a.send("GET", `/jobs?${query}`)).json().items.map((j: { title: string }) => j.title);
  expect(await titles("q=data&sort=score")).toEqual(["Data Engineer", "Data Analyst"]);
  expect(await titles("minScore=50")).toEqual(["Data Engineer"]);
  expect(await titles("pageSize=1&page=2")).toHaveLength(1);
  expect((await a.send("PATCH", `/jobs/${ids[1]}`, { description: "Cook" })).statusCode).toBe(200);
  expect((await a.send("POST", `/jobs/${ids[1]}/dismiss`)).statusCode).toBe(204);
  expect(await titles("q=chef")).toEqual([]);
});

test("imports a job-alert email", async () => {
  const upload = (body: string) => a.send("POST", "/jobs/import-email", Buffer.from(
    `--b\r\nContent-Disposition: form-data; name="file"; filename="a.eml"\r\n\r\nContent-Type: text/html\r\n\r\n${body}\r\n--b--\r\n`,
  ), { "content-type": "multipart/form-data; boundary=b" });
  const html = '<a href="https://wellfound.com/jobs/12-dev">Developer</a><a href="https://www.linkedin.com/comm/jobs/view/9">SRE</a>';
  expect((await upload(html)).json()).toEqual({ found: 2, added: 2 });
  expect((await upload(html)).json()).toEqual({ found: 2, added: 0 });
  expect((await upload("<p>Hello</p>")).statusCode).toBe(422);
});

test("validates searches and queues one run at a time", async () => {
  const create = (payload: object) => a.send("POST", "/searches", { name: "S", ...payload });
  expect((await create({ source: "LINKEDIN", board: "x" })).statusCode).toBe(400);
  expect((await create({ source: "LEVER", board: "../x" })).statusCode).toBe(400);
  expect((await create({ source: "ADZUNA", country: "in" })).statusCode).toBe(400);
  const search = (await create({ source: "LEVER", board: "acme" })).json();
  const first = await a.send("POST", `/searches/${search.id}/run`);
  expect(first.statusCode, first.body).toBe(202);
  expect((await a.send("POST", `/searches/${search.id}/run`)).json().id).toBe(first.json().id);
  expect(add).toHaveBeenCalledTimes(1);
  expect((await b.send("POST", `/searches/${search.id}/run`)).statusCode).toBe(404);
  expect((await b.send("GET", `/runs/${first.json().id}`)).statusCode).toBe(404);
});

test("marks the run failed when the queue is down", async () => {
  add.mockRejectedValue(new Error("redis down"));
  const search = (await a.send("POST", "/searches", { name: "S", source: "ASHBY", board: "acme" })).json();
  expect((await a.send("POST", `/searches/${search.id}/run`)).statusCode).toBe(500);
  expect((await a.send("GET", "/runs")).json()).toMatchObject([{ status: "FAILED", error: "The background queue is unavailable." }]);
});
