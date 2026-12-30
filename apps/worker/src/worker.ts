import { createAi, type Ai, type AiOptions } from "@job-agent/core/ai";
import { QUEUE, redisConnection, type AgentJob, type AgentQueue } from "@job-agent/core/queue";
import { startRun } from "@job-agent/core/runs";
import type { SourceOptions } from "@job-agent/core/sources";
import type { AgentType, Prisma, PrismaClient } from "@job-agent/db";
import { UnrecoverableError, Worker, type Job } from "bullmq";
import { isPermanent, runAnalyzer, runApplication, runMatcher, runResume } from "./ai-agents.ts";
import type { FetchPage } from "./website.ts";
import { runFinder } from "./finder.ts";
import { finishPreparing, huntInput, runHunt } from "./hunt.ts";

export interface WorkerDeps {
  db: PrismaClient;
  queue: AgentQueue;
  redisUrl: string;
  sources: SourceOptions;
  ai: AiOptions;
  loadPage?: FetchPage;
  queueName?: string;
}

const SEARCH_INTERVAL = 6 * 60 * 60 * 1000;

export function createWorker(deps: WorkerDeps) {
  const { db, queue } = deps;
  type Agent = (userId: string, input: unknown, ai: Ai) => Promise<Prisma.InputJsonObject>;
  const agents: Partial<Record<AgentType, Agent>> = {
    FINDER: async (userId, input, ai) => {
      if (huntInput.safeParse(input).success) return runHunt(db, queue, ai, userId, input, deps.sources);
      const result = await runFinder(db, userId, input, deps.sources);
      return { ...result, ...(await runMatcher(db, userId, {})) };
    },
    ANALYZER: (userId, input, ai) => runAnalyzer(db, ai, userId, input),
    MATCHER: (userId, input) => runMatcher(db, userId, input),
    RESUME: (userId, input, ai) => runResume(db, ai, userId, input),
    APPLICATION: (userId, input, ai) => runApplication(db, ai, userId, input, deps.loadPage),
  };

  const process = async (job: Job<AgentJob>) => {
    const run = await db.agentRun.findUnique({ where: { id: job.data.runId } });
    if (!run) return; // The account was deleted while the job was queued.
    const agent = agents[run.agent];
    const usage = { inputTokens: 0, outputTokens: 0 };
    const ai = createAi(deps.ai, (input, output) => {
      usage.inputTokens += input;
      usage.outputTokens += output;
    });
    try {
      if (!agent) throw new UnrecoverableError(`No processor for agent ${run.agent}.`);
      await db.agentRun.update({ where: { id: run.id }, data: { status: "RUNNING", startedAt: new Date(), error: null } });
      const output = await agent(run.userId, run.input, ai);
      await db.agentRun.update({ where: { id: run.id }, data: { status: "SUCCEEDED", output, finishedAt: new Date(), ...increments(usage) } });
    } catch (cause) {
      const error = isPermanent(cause) ? new UnrecoverableError((cause as Error).message) : cause;
      const final = error instanceof UnrecoverableError || job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      await db.agentRun.updateMany({
        where: { id: run.id },
        data: {
          status: final ? "FAILED" : "QUEUED",
          error: error instanceof Error ? error.message.slice(0, 1000) : "Unknown error",
          finishedAt: final ? new Date() : null,
          ...increments(usage),
        },
      });
      const { applicationId, task } = run.input as { applicationId?: string; task?: string };
      if (final && task === "PREPARE" && applicationId) await finishPreparing(db, applicationId, error instanceof Error ? error.message : "Unknown error");
      throw error;
    }
  };

  return new Worker<AgentJob>(deps.queueName ?? QUEUE, process, {
    connection: { ...redisConnection(deps.redisUrl), maxRetriesPerRequest: null },
    concurrency: 3,
  });
}

/** Added to the stored totals, so failed attempts are counted too. */
const increments = (usage: { inputTokens: number; outputTokens: number }) => ({
  inputTokens: { increment: usage.inputTokens },
  outputTokens: { increment: usage.outputTokens },
});

/** Queues every enabled search that has not run recently. */
export async function sweepSearches(db: PrismaClient, queue: AgentQueue) {
  const due = await db.savedSearch.findMany({
    where: { enabled: true, OR: [{ lastRunAt: null }, { lastRunAt: { lt: new Date(Date.now() - SEARCH_INTERVAL) } }] },
    orderBy: { lastRunAt: { sort: "asc", nulls: "first" } },
    take: 500,
  });
  for (const search of due) await startRun(db, queue, search.userId, "FINDER", { searchId: search.id });
  return due.length;
}
