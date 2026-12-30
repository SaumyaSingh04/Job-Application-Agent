import { createQueue } from "@job-agent/core/queue";
import { createDb } from "@job-agent/db";
import { buildApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { createGoogle } from "./google.ts";
import { createMailer } from "./mailer.ts";

const config = loadConfig();
const db = createDb(config.databaseUrl);
const queue = createQueue(config.redisUrl);
const app = await buildApp({ config, db, queue, mailer: createMailer(process.env), google: createGoogle(process.env, config.webOrigin) });
queue.on("error", (error) => app.log.error(error));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await app.close();
    await queue.close();
    await db.$disconnect();
    process.exit(0);
  });
}

await app.listen({ port: config.port, host: process.env.API_HOST ?? "127.0.0.1" });
