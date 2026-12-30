import { createHash } from "node:crypto";
import { letterDocx, parsedResumeSchema, resumeDocx } from "@job-agent/core/resume";
import type { Document } from "@job-agent/db";
import { z } from "zod";
import type { Deps } from "./app.ts";
import { HttpError } from "./errors.ts";

export const letterSchema = z.object({ paragraphs: z.array(z.string().max(5000)).min(1).max(20) });
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export async function renderDocument({ db }: Deps, userId: string, document: Document) {
  if (document.type === "INTERVIEW_PREP") throw new HttpError(409, "This document cannot be downloaded.");
  const { profile, email } = await db.user.findUniqueOrThrow({ where: { id: userId }, include: { profile: true } });
  if (!profile) throw new HttpError(409, "Complete your profile first.");
  const contact = { ...profile, email, links: z.record(z.string(), z.string()).parse(profile.links) };
  const isResume = document.type === "RESUME";
  const data = isResume
    ? await resumeDocx(contact, parsedResumeSchema.parse(document.content))
    : await letterDocx(contact, letterSchema.parse(document.content).paragraphs);
  return { data, mimeType: DOCX, fileName: `${isResume ? "resume" : "cover-letter"}-v${document.version}.docx` };
}

/** Resolves a form plan's file reference, only if it belongs to this user and application. */
async function findFile({ db }: Deps, userId: string, applicationId: string, reference: string) {
  const [kind, id = ""] = reference.split(":");
  if (kind === "resume") {
    const resume = await db.resume.findFirst({ where: { id, userId } });
    if (resume) return { kind: "resume", resume } as const;
  } else {
    const document = await db.document.findFirst({ where: { id, applicationId, application: { userId } } });
    if (document) return { kind: "document", document } as const;
  }
  throw new HttpError(409, "An attached file no longer exists. Choose another one.");
}

export async function loadFile(deps: Deps, userId: string, applicationId: string, reference: string) {
  const file = await findFile(deps, userId, applicationId, reference);
  if (file.kind === "document") return renderDocument(deps, userId, file.document);
  return { data: await deps.storage.read(file.resume.storageKey), mimeType: file.resume.mimeType, fileName: file.resume.fileName };
}

export async function fileDigest(deps: Deps, userId: string, applicationId: string, reference: string): Promise<string> {
  const file = await findFile(deps, userId, applicationId, reference);
  if (file.kind === "resume") return file.resume.sha256;
  // Generated files also contain contact details, so those are part of what the user approves.
  const { profile, email } = await deps.db.user.findUniqueOrThrow({ where: { id: userId }, include: { profile: true } });
  const contact = [email, profile?.fullName, profile?.phone, profile?.location, profile?.links];
  return createHash("sha256").update(JSON.stringify([file.document.content, contact])).digest("hex");
}
