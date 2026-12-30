import { parseAlertEmail } from "@job-agent/core/alert-email";
import { inPlaces, placeKeywords } from "@job-agent/core/role";
import { startRun } from "@job-agent/core/runs";
import type { Prisma } from "@job-agent/db";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { Deps } from "../app.ts";
import { HttpError } from "../errors.ts";
import { savePrivateJob } from "../private-jobs.ts";
import { rescore } from "../rescore.ts";
import { requireUser } from "../sessions.ts";

const params = z.object({ id: z.uuid() });
const listQuery = z.object({
  q: z.string().trim().max(200).default(""),
  /** Places separated by commas. A country also finds its main cities. */
  location: z.string().trim().max(200).default(""),
  minScore: z.coerce.number().int().min(0).max(100).optional(),
  remote: z.enum(["true"]).optional(),
  sort: z.enum(["score", "newest"]).default("newest"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
const manualBody = z.strictObject({
  url: z.url({ protocol: /^https?$/ }).max(2000),
  title: z.string().trim().min(1).max(300),
  company: z.string().trim().min(1).max(200),
  location: z.string().trim().max(200).default(""),
  description: z.string().trim().max(50_000).default(""),
});

export const jobRoutes = (deps: Deps): FastifyPluginAsync => async (app) => {
  const { db } = deps;
  app.addHook("onRequest", requireUser(deps));

  app.get("/", async (request) => {
    const query = listQuery.parse(request.query);
    let places: Prisma.JobWhereInput = {};
    if (query.location) {
      // Compared here, so that the filter and the searches agree and "India" does not find "Indiana".
      const wanted = placeKeywords(query.location);
      const known = await db.job.findMany({ where: { userJobs: { some: { userId: request.userId } } }, distinct: ["location", "remote"], select: { location: true, remote: true } });
      const matching = known.filter((job) => inPlaces(job, wanted)).map(({ location, remote }) => ({ location, remote }));
      // Prisma ignores an empty OR here, which would show every job.
      places = matching.length ? { AND: { OR: matching } } : { id: { in: [] } };
    }
    const where: Prisma.UserJobWhereInput = {
      userId: request.userId,
      dismissedAt: null,
      duplicateOf: null,
      ...(query.minScore === undefined ? {} : { score: { gte: query.minScore } }),
      job: {
        closedAt: null,
        ...places,
        ...(query.remote ? { remote: true } : {}),
        ...(query.q ? { OR: (["title", "company", "location"] as const).map((field) => ({ [field]: { contains: query.q, mode: "insensitive" } })) } : {}),
      },
    };
    const newest = [{ createdAt: "desc" }, { jobId: "asc" }] satisfies Prisma.UserJobOrderByWithRelationInput[];
    const [total, rows] = await Promise.all([
      db.userJob.count({ where }),
      db.userJob.findMany({
        where,
        orderBy: query.sort === "score" ? [{ score: { sort: "desc", nulls: "last" } }, ...newest] : newest,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: { job: { omit: { description: true, analysis: true, dedupeKey: true, ownerId: true } } },
      }),
    ]);
    return { total, page: query.page, items: rows.map(({ job, score, createdAt }) => ({ ...job, score, foundAt: createdAt })) };
  });

  const findRow = async (userId: string, rawParams: unknown) => {
    const row = await db.userJob.findUnique({
      where: { userId_jobId: { userId, jobId: params.parse(rawParams).id } },
      include: { job: { omit: { dedupeKey: true, ownerId: true } } },
    });
    if (!row) throw new HttpError(404, "Job not found.");
    return row;
  };

  app.get("/:id", async (request) => {
    const { job, score, breakdown, createdAt } = await findRow(request.userId, request.params);
    return { ...job, score, breakdown, foundAt: createdAt };
  });

  app.post("/", async (request, reply) => {
    const { url, ...job } = manualBody.parse(request.body);
    const { job: saved, created } = await savePrivateJob(db, request.userId, "MANUAL", url, job);
    if (created) await rescore(deps, request.log, request.userId);
    return reply.code(created ? 201 : 200).send({ id: saved.id, created });
  });

  app.post("/import-email", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request) => {
    const file = await request.file();
    if (!file) throw new HttpError(400, "Choose a saved email (.eml) to import.");
    const jobs = await parseAlertEmail(await file.toBuffer()).catch(() => { throw new HttpError(422, "This email could not be read."); });
    if (!jobs.length) throw new HttpError(422, "No job links from LinkedIn, Naukri, Indeed, Wellfound or Foundit were found in this email.");
    let added = 0;
    for (const job of jobs.slice(0, 200)) {
      const { created } = await savePrivateJob(db, request.userId, "EMAIL_ALERT", job.url, {
        title: job.title || "Untitled job", company: "", location: "", description: "",
      });
      if (created) added++;
    }
    if (added) await rescore(deps, request.log, request.userId);
    return { found: jobs.length, added };
  });

  /** Lets the user complete a job they added. Shared jobs come from the source and are read-only. */
  app.patch("/:id", async (request) => {
    const { jobId } = await findRow(request.userId, request.params);
    const data = z.strictObject({
      title: manualBody.shape.title, company: manualBody.shape.company,
      location: z.string().trim().max(200), description: z.string().trim().max(50_000),
    }).partial().parse(request.body);
    const { count } = await db.job.updateMany({ where: { id: jobId, ownerId: request.userId }, data: { ...data, analyzedAt: null } });
    if (!count) throw new HttpError(403, "Only jobs you added can be edited.");
    await rescore(deps, request.log, request.userId);
    return { id: jobId };
  });

  app.post("/:id/analyze", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
    const { userId, jobId } = await findRow(request.userId, request.params);
    return reply.code(202).send(await startRun(db, deps.queue, userId, "ANALYZER", { jobId }));
  });

  app.post("/:id/dismiss", async (request, reply) => {
    const { userId, jobId } = await findRow(request.userId, request.params);
    await db.userJob.update({ where: { userId_jobId: { userId, jobId } }, data: { dismissedAt: new Date() } });
    return reply.code(204).send();
  });
};
