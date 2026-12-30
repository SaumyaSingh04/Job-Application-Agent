import { randomUUID } from "node:crypto";
import { createQueue } from "@job-agent/core/queue";
import { startRun } from "@job-agent/core/runs";
import { createDb } from "@job-agent/db";
import type { Worker } from "bullmq";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { createWorker, sweepSearches } from "../src/worker.ts";

const db = createDb(process.env.TEST_DATABASE_URL ?? "postgresql://jobagent:jobagent@127.0.0.1:55432/jobagent_test");
const redisUrl = process.env.TEST_REDIS_URL ?? "redis://127.0.0.1:56379";
const queueName = `test-${randomUUID()}`;
const queue = createQueue(redisUrl, queueName);
const board = `t${Date.now().toString(36)}`;
let response = () => new Response("{}", { status: 404 });
let worker: Worker;
let userId: string;

beforeAll(async () => {
  await queue.waitUntilReady();
  worker = createWorker({ db, queue, redisUrl, queueName, sources: { fetch: async () => response() }, ai: { apiKey: "" } });
  await worker.waitUntilReady();
  userId = (await db.user.create({ data: { email: `${board}@example.com`, passwordHash: "x", profile: { create: {} } } })).id;
});

afterAll(async () => {
  await worker?.close();
  await queue.obliterate({ force: true });
  await queue.close();
  if (userId) await db.user.delete({ where: { id: userId } });
  await db.job.deleteMany({ where: { dedupeKey: { startsWith: `GREENHOUSE:${board}` } } });
  await db.$disconnect();
});

const serve = (...ids: number[]) => {
  response = () => Response.json({ jobs: ids.map((id) => ({ id, title: `Engineer ${id}`, absolute_url: `https://acme.example/${id}` })) });
};
const newSearch = (name: string) => db.savedSearch.create({ data: { userId, name: "s", source: "GREENHOUSE", board: name } });
const finished = (id: string) => vi.waitFor(async () => {
  const run = await db.agentRun.findUniqueOrThrow({ where: { id } });
  expect(["SUCCEEDED", "FAILED"]).toContain(run.status);
  return run;
}, { timeout: 15_000, interval: 100 });
const runSearch = async (searchId: string) => finished((await startRun(db, queue, userId, "FINDER", { searchId })).id);

test("adds new jobs once, closes missing ones and reopens them", async () => {
  const { id } = await newSearch(board);
  serve(1, 2);
  expect(await runSearch(id)).toMatchObject({ status: "SUCCEEDED", output: { found: 2, added: 2, closed: 0 } });
  serve(2);
  expect((await runSearch(id)).output).toMatchObject({ found: 1, added: 0, closed: 1 });
  const first = () => db.job.findUniqueOrThrow({ where: { dedupeKey: `GREENHOUSE:${board}:1` } });
  expect((await first()).closedAt).not.toBeNull();
  serve(1, 2);
  await runSearch(id);
  expect((await first()).closedAt).toBeNull();
  expect(await db.notification.count({ where: { userId } })).toBe(1);
});

test("does not close jobs when the board fails to load", async () => {
  const { id } = await newSearch(board);
  response = () => new Response("{}", { status: 404 });
  const run = await runSearch(id);
  expect(run).toMatchObject({ status: "FAILED", error: `No public greenhouse job board named "${board}".` });
  expect(await db.job.count({ where: { dedupeKey: { startsWith: `GREENHOUSE:${board}:` }, closedAt: null } })).toBe(2);
});

test("the sweep queues only searches that are due", async () => {
  await db.savedSearch.deleteMany({ where: { userId } });
  const due = await newSearch(board);
  const recent = await db.savedSearch.create({ data: { userId, name: "r", source: "GREENHOUSE", board, lastRunAt: new Date() } });
  serve(1);
  await db.agentRun.deleteMany({ where: { userId } });
  await sweepSearches(db, queue);
  const runs = await db.agentRun.findMany({ where: { userId } });
  expect(runs.map((r) => r.input)).toEqual([{ searchId: due.id }]);
  expect(recent.id).not.toBe(due.id);
  await finished(runs[0]!.id);
});
