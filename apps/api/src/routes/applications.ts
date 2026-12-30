import { followUpDate, openApplication } from "@job-agent/core/applications";
import { parsedResumeSchema } from "@job-agent/core/resume";
import { startRun } from "@job-agent/core/runs";
import { isSensitive } from "@job-agent/core/writing";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { Deps } from "../app.ts";
import { letterSchema, renderDocument } from "../documents.ts";
import { HttpError } from "../errors.ts";
import { requireUser } from "../sessions.ts";

const status = z.enum(["SAVED", "APPLIED", "INTERVIEW", "REJECTED", "OFFER"]);
const params = z.object({ id: z.uuid() });
const nested = z.object({ id: z.uuid(), childId: z.uuid() });
const patchBody = z.strictObject({
  status, note: z.string().trim().max(1000), notes: z.string().max(20_000), followUpAt: z.coerce.date().nullable(),
}).partial();
const jobSummary = { id: true, title: true, company: true, location: true, url: true, applyUrl: true, platform: true, closedAt: true } as const;

export const applicationRoutes = (deps: Deps): FastifyPluginAsync => async (app) => {
  const { db, queue } = deps;
  app.addHook("onRequest", requireUser(deps));
  const aiLimit = { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } };

  const find = async (userId: string, id: string) => {
    const application = await db.application.findFirst({ where: { id, userId } });
    if (!application) throw new HttpError(404, "Application not found.");
    return application;
  };

  app.get("/", async (request) => {
    const query = z.object({ status: status.optional() }).parse(request.query);
    return db.application.findMany({
      where: { userId: request.userId, status: query.status },
      omit: { formPlan: true }, include: { job: { select: jobSummary } }, orderBy: { updatedAt: "desc" }, take: 1000,
    });
  });

  app.post("/", async (request, reply) => {
    const { jobId } = z.strictObject({ jobId: z.uuid() }).parse(request.body);
    const { userId } = request;
    if (!(await db.userJob.findUnique({ where: { userId_jobId: { userId, jobId } } }))) throw new HttpError(404, "Job not found.");
    const { application, created } = await openApplication(db, userId, jobId);
    return reply.code(created ? 201 : 200).send(application);
  });

  app.get("/:id", async (request) => {
    const { id } = await find(request.userId, params.parse(request.params).id);
    return db.application.findUniqueOrThrow({
      where: { id }, omit: { contacts: true },
      include: {
        job: { omit: { dedupeKey: true, ownerId: true } },
        events: { orderBy: { createdAt: "asc" } }, documents: { orderBy: { createdAt: "desc" } }, answers: { orderBy: { createdAt: "asc" } },
      },
    });
  });

  app.patch("/:id", async (request) => {
    const { id } = params.parse(request.params);
    const { note = "", status: next, ...data } = patchBody.parse(request.body);
    await find(request.userId, id);
    return db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Application" WHERE id = ${id}::uuid FOR UPDATE`;
      const current = await tx.application.findUniqueOrThrow({ where: { id } });
      if (next && next !== current.status) {
        await tx.applicationEvent.create({ data: { applicationId: id, fromStatus: current.status, toStatus: next, note } });
      }
      const appliedAt = next && next !== "SAVED" ? current.appliedAt ?? new Date() : undefined;
      const followUpAt = next === "APPLIED" && next !== current.status && !current.followUpAt ? followUpDate() : undefined;
      return tx.application.update({ where: { id }, data: { followUpAt, ...data, status: next, appliedAt } });
    });
  });

  app.delete("/:id", async (request, reply) => {
    const { id } = await find(request.userId, params.parse(request.params).id);
    await db.application.delete({ where: { id } });
    return reply.code(204).send();
  });

  app.post("/:id/resume", aiLimit, async (request, reply) => {
    const { id } = await find(request.userId, params.parse(request.params).id);
    return reply.code(202).send(await startRun(db, queue, request.userId, "RESUME", { applicationId: id }));
  });

  app.post("/:id/cover-letter", aiLimit, async (request, reply) => {
    const { id } = await find(request.userId, params.parse(request.params).id);
    return reply.code(202).send(await startRun(db, queue, request.userId, "APPLICATION", { applicationId: id, task: "LETTER" }));
  });

  app.post("/:id/interview", aiLimit, async (request, reply) => {
    const { id } = await find(request.userId, params.parse(request.params).id);
    return reply.code(202).send(await startRun(db, queue, request.userId, "APPLICATION", { applicationId: id, task: "INTERVIEW" }));
  });

  app.post("/:id/questions", aiLimit, async (request, reply) => {
    const { id } = await find(request.userId, params.parse(request.params).id);
    const { questions } = z.strictObject({ questions: z.array(z.string().trim().min(3).max(1000)).min(1).max(50) }).parse(request.body);
    await db.applicationAnswer.createMany({
      data: questions.map((question) => ({ applicationId: id, question, answer: "", needsUser: isSensitive(question) })), skipDuplicates: true,
    });
    return reply.code(202).send(await startRun(db, queue, request.userId, "APPLICATION", { applicationId: id, task: "ANSWERS" }));
  });

  app.put("/:id/answers/:childId", async (request) => {
    const { id, childId } = nested.parse(request.params);
    await find(request.userId, id);
    const { answer } = z.strictObject({ answer: z.string().trim().max(10_000) }).parse(request.body);
    const { count } = await db.applicationAnswer.updateMany({ where: { id: childId, applicationId: id }, data: { answer, needsUser: !answer, automatic: false } });
    if (!count) throw new HttpError(404, "Answer not found.");
    return { id: childId, answer };
  });

  const findDocument = async (userId: string, rawParams: unknown) => {
    const { id, childId } = nested.parse(rawParams);
    await find(userId, id);
    const document = await db.document.findFirst({ where: { id: childId, applicationId: id } });
    if (!document) throw new HttpError(404, "Document not found.");
    return document;
  };

  app.put("/:id/documents/:childId", async (request) => {
    const document = await findDocument(request.userId, request.params);
    if (document.type === "INTERVIEW_PREP") throw new HttpError(409, "This document cannot be edited.");
    const content = (document.type === "RESUME" ? parsedResumeSchema : letterSchema).parse(request.body);
    return db.document.update({ where: { id: document.id }, data: { content } });
  });

  app.get("/:id/documents/:childId/docx", async (request, reply) => {
    const document = await findDocument(request.userId, request.params);
    const file = await renderDocument(deps, request.userId, document);
    return reply.type(file.mimeType).header("content-disposition", `attachment; filename="${file.fileName}"`).send(file.data);
  });
};
