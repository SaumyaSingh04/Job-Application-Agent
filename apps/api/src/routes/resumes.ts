import { createHash, randomUUID } from "node:crypto";
import { basename } from "node:path";
import { extractResumeText, PDF, ResumeError } from "@job-agent/core/resume-text";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { Deps } from "../app.ts";
import { HttpError } from "../errors.ts";
import { rescore } from "../rescore.ts";
import { requireUser } from "../sessions.ts";

const params = z.object({ id: z.uuid() });
const MAX_RESUMES = 20;
const summary = { id: true, fileName: true, mimeType: true, sizeBytes: true, isPrimary: true, createdAt: true } as const;

export const resumeRoutes = (deps: Deps): FastifyPluginAsync => async (app) => {
  const { db, storage } = deps;
  app.addHook("onRequest", requireUser(deps));

  const find = async (userId: string, rawParams: unknown) => {
    const resume = await db.resume.findFirst({ where: { id: params.parse(rawParams).id, userId } });
    if (!resume) throw new HttpError(404, "Resume not found.");
    return resume;
  };

  app.get("/", async ({ userId }) =>
    db.resume.findMany({ where: { userId }, select: summary, orderBy: { createdAt: "desc" } }),
  );

  app.post("/", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
    const { userId } = request;
    const file = await request.file();
    if (!file) throw new HttpError(400, "Choose a file to upload.");
    const data = await file.toBuffer();

    const sha256 = createHash("sha256").update(data).digest("hex");
    if (await db.resume.findUnique({ where: { userId_sha256: { userId, sha256 } } })) {
      throw new HttpError(409, "You have already uploaded this file.");
    }
    const count = await db.resume.count({ where: { userId } });
    if (count >= MAX_RESUMES) throw new HttpError(409, `You can store up to ${MAX_RESUMES} resumes.`);

    const { mimeType, text } = await extractResumeText(data).catch((error: unknown) => {
      if (error instanceof ResumeError) throw new HttpError(422, error.message);
      throw error;
    });

    const id = randomUUID();
    const storageKey = `${userId}/${id}.${mimeType === PDF ? "pdf" : "docx"}`;
    await storage.save(storageKey, data);
    try {
      const resume = await db.resume.create({
        data: {
          id, userId, sha256, storageKey, mimeType, text,
          fileName: basename(file.filename).slice(0, 200) || "resume",
          sizeBytes: data.length,
          isPrimary: count === 0,
        },
        select: summary,
      });
      if (resume.isPrimary) await rescore(deps, request.log, userId);
      return reply.code(201).send(resume);
    } catch (error) {
      await storage.remove(storageKey);
      throw error;
    }
  });

  app.get("/:id", async (request) => {
    const { storageKey: _key, sha256: _hash, ...resume } = await find(request.userId, request.params);
    return resume;
  });

  app.get("/:id/file", async (request, reply) => {
    const resume = await find(request.userId, request.params);
    const data = await storage.read(resume.storageKey);
    return reply
      .type(resume.mimeType)
      .header("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(resume.fileName)}`)
      .send(data);
  });

  app.post("/:id/primary", async (request) => {
    const { id } = await find(request.userId, request.params);
    await db.$transaction([
      db.resume.updateMany({ where: { userId: request.userId }, data: { isPrimary: false } }),
      db.resume.update({ where: { id }, data: { isPrimary: true } }),
    ]);
    await rescore(deps, request.log, request.userId);
    return { id, isPrimary: true };
  });

  app.delete("/:id", async (request, reply) => {
    const resume = await find(request.userId, request.params);
    await storage.remove(resume.storageKey);
    await db.resume.delete({ where: { id: resume.id } });
    if (resume.isPrimary) {
      const next = await db.resume.findFirst({ where: { userId: request.userId }, orderBy: { createdAt: "desc" } });
      if (next) await db.resume.update({ where: { id: next.id }, data: { isPrimary: true } });
      await rescore(deps, request.log, request.userId);
    }
    return reply.code(204).send();
  });
};
