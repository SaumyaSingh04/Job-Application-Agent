import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import type { AgentQueue } from "@job-agent/core/queue";
import type { PrismaClient } from "@job-agent/db";
import Fastify, { type FastifyError } from "fastify";
import { ZodError } from "zod";
import type { Config } from "./config.ts";
import { HttpError } from "./errors.ts";
import { analyticsRoutes } from "./routes/analytics.ts";
import { applicationRoutes } from "./routes/applications.ts";
import { authRoutes } from "./routes/auth.ts";
import { formRoutes } from "./routes/forms.ts";
import { huntRoutes } from "./routes/hunt.ts";
import { outreachRoutes } from "./routes/outreach.ts";
import { jobRoutes } from "./routes/jobs.ts";
import { notificationRoutes } from "./routes/notifications.ts";
import { profileRoutes } from "./routes/profile.ts";
import { resumeRoutes } from "./routes/resumes.ts";
import { runRoutes } from "./routes/runs.ts";
import { searchRoutes } from "./routes/searches.ts";
import { registerSessions } from "./sessions.ts";
import type { Google } from "./google.ts";
import type { Mailer } from "./mailer.ts";
import { createStorage, type Storage } from "./storage.ts";

export interface Services {
  config: Config;
  db: PrismaClient;
  queue: AgentQueue;
  mailer?: Mailer | null;
  google?: Google | null;
}

export interface Deps extends Services {
  storage: Storage;
}

export async function buildApp(services: Services, options: { logger?: boolean } = {}) {
  const { config, db } = services;
  const deps: Deps = { ...services, storage: createStorage(config) };
  const app = Fastify({
    logger: options.logger === false ? false : { redact: ["req.headers.cookie", "req.headers.authorization"] },
    bodyLimit: 1024 * 1024,
    // Rate limits use the client address, which a proxy hides unless it is trusted.
    trustProxy: (_address, hop) => hop < config.trustedProxies,
  });

  await app.register(helmet);
  await app.register(cors, { origin: config.webOrigin, credentials: true, methods: ["GET", "POST", "PUT", "PATCH", "DELETE"] });
  await app.register(cookie);
  await app.register(rateLimit, { max: 300, timeWindow: "1 minute" });
  await app.register(multipart, { limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0 } });

  app.setErrorHandler((error: FastifyError | HttpError | ZodError, request, reply) => {
    if (error instanceof ZodError) {
      const issues = error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
      return reply.code(400).send({ error: "Invalid input.", issues });
    }
    const status = error.statusCode ?? 500;
    if (status >= 500) {
      request.log.error(error);
      return reply.code(500).send({ error: "Something went wrong." });
    }
    return reply.code(status).send({ error: error.message });
  });

  registerSessions(app, deps);

  app.get("/health", async () => {
    await db.$queryRaw`SELECT 1`;
    return { ok: true };
  });
  await app.register(authRoutes(deps), { prefix: "/auth" });
  await app.register(profileRoutes(deps), { prefix: "/profile" });
  await app.register(resumeRoutes(deps), { prefix: "/resumes" });
  await app.register(searchRoutes(deps), { prefix: "/searches" });
  await app.register(jobRoutes(deps), { prefix: "/jobs" });
  await app.register(runRoutes(deps), { prefix: "/runs" });
  await app.register(applicationRoutes(deps), { prefix: "/applications" });
  await app.register(formRoutes(deps), { prefix: "/applications" });
  await app.register(outreachRoutes(deps), { prefix: "/applications" });
  await app.register(huntRoutes(deps), { prefix: "/hunt" });
  await app.register(analyticsRoutes(deps), { prefix: "/analytics" });
  await app.register(notificationRoutes(deps), { prefix: "/notifications" });
  return app;
}
