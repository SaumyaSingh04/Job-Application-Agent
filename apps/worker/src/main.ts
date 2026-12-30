import { FREE_MODELS } from "@job-agent/core/ai";
import { fileURLToPath } from "node:url";
import { createQueue } from "@job-agent/core/queue";
import { createDb } from "@job-agent/db";
import { config as loadEnv } from "dotenv";
import { z } from "zod";
import { sweepHunts } from "./hunt.ts";
import { sendFollowUps } from "./tracker.ts";
import { createWorker, sweepSearches } from "./worker.ts";

loadEnv({ path: fileURLToPath(new URL("../../../.env", import.meta.url)), quiet: true });
const env = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  OPENROUTER_API_KEY: z.string().trim().default(""),
  OPENROUTER_MODEL: z.string().trim().default(""),
  OPENROUTER_FREE_MODELS: z.string().default(FREE_MODELS.join(",")),
  ADZUNA_APP_ID: z.string().default(""),
  ADZUNA_APP_KEY: z.string().default(""),
}).parse(process.env);

const db = createDb(env.DATABASE_URL);
const queue = createQueue(env.REDIS_URL);
const adzuna = env.ADZUNA_APP_ID && env.ADZUNA_APP_KEY ? { appId: env.ADZUNA_APP_ID, appKey: env.ADZUNA_APP_KEY } : null;
const worker = createWorker({ db, queue, redisUrl: env.REDIS_URL, sources: { adzuna }, ai: { apiKey: env.OPENROUTER_API_KEY, model: env.OPENROUTER_MODEL, freeModels: env.OPENROUTER_FREE_MODELS.split(",").map((m) => m.trim()).filter(Boolean) } });
if (!env.OPENROUTER_API_KEY) console.warn("OPENROUTER_API_KEY is not set. AI features are off.");

worker.on("ready", () => console.log("Worker ready."));
worker.on("error", (error) => console.error("Worker error:", error.message));
worker.on("failed", (job, error) => console.error(`Run ${job?.data.runId} failed: ${error.message}`));
queue.on("error", (error) => console.error("Queue error:", error.message));

const sweep = () => Promise.all([sweepSearches(db, queue), sweepHunts(db, queue), sendFollowUps(db)]).catch((error: Error) => console.error("Sweep failed:", error.message));
await queue.waitUntilReady();
await sweep();
const timer = setInterval(sweep, 10 * 60 * 1000);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    clearInterval(timer);
    await worker.close();
    await queue.close();
    await db.$disconnect();
    process.exit(0);
  });
}
