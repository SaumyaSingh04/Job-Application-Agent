import type { AgentType, Prisma, PrismaClient } from "@job-agent/db";
import type { AgentQueue } from "./queue.ts";

/**
 * Records a run and queues it. An unfinished run with the same input is returned instead of
 * starting a second one. Matching is the exception: a running match may already have read old
 * data, so only one that has not started counts. `input` must be a flat object of strings.
 */
export async function startRun(db: PrismaClient, queue: AgentQueue, userId: string, agent: AgentType, input: Record<string, string>) {
  const active = await db.agentRun.findFirst({
    where: { userId, agent, status: { in: agent === "MATCHER" ? ["QUEUED"] : ["QUEUED", "RUNNING"] }, input: { equals: input as Prisma.InputJsonObject } },
  });
  if (active) return active;

  const run = await db.agentRun.create({ data: { userId, agent, input } });
  try {
    await queue.add(agent, { runId: run.id }, { jobId: run.id });
  } catch (error) {
    await db.agentRun.update({
      where: { id: run.id },
      data: { status: "FAILED", error: "The background queue is unavailable.", finishedAt: new Date() },
    });
    throw error;
  }
  return run;
}
