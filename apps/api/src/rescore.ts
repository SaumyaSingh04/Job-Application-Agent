import { startRun } from "@job-agent/core/runs";
import type { FastifyBaseLogger } from "fastify";
import type { Deps } from "./app.ts";

/** Queues new match scores. The user's change is already saved, so a queue problem is only logged. */
export async function rescore({ db, queue }: Deps, log: FastifyBaseLogger, userId: string) {
  await startRun(db, queue, userId, "MATCHER", {}).catch((error: unknown) => log.error(error));
}
