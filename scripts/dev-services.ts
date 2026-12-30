/** Runs real PostgreSQL and a Redis-compatible server without Docker. For development only. */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import { RedisMemoryServer } from "redis-memory-server";

const databaseDir = resolve(".data/postgres");
const postgres = new EmbeddedPostgres({
  databaseDir,
  user: "jobagent",
  password: "jobagent",
  port: 55432,
  persistent: true,
  initdbFlags: ["--encoding=UTF8", "--locale=C"],
  onLog: () => {},
});

const fresh = !existsSync(resolve(databaseDir, "PG_VERSION"));
if (fresh) await postgres.initialise();
await postgres.start();
if (fresh) for (const name of ["jobagent", "jobagent_test"]) await postgres.createDatabase(name);
console.log("PostgreSQL ready on 127.0.0.1:55432");

const redis = new RedisMemoryServer({ instance: { port: 56379, ip: "127.0.0.1" } });
console.log(`Redis ready on 127.0.0.1:${await redis.getPort()}`);

let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    await Promise.allSettled([redis.stop(), postgres.stop()]);
    process.exit(0);
  });
}
setInterval(() => {}, 1 << 30);
