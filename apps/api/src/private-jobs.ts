import { createHash } from "node:crypto";
import { parseJobLink } from "@job-agent/core/alert-email";
import type { JobPlatform, JobSourceType, Prisma, PrismaClient } from "@job-agent/db";

type Details = Pick<Prisma.JobCreateManyInput, "title" | "company" | "location" | "description">;

/** Creates a job only this user can see, or returns the copy they already have. */
export async function savePrivateJob(db: PrismaClient, userId: string, source: JobSourceType, rawUrl: string, details: Details, platform?: JobPlatform) {
  const link = parseJobLink(rawUrl);
  const url = link?.url ?? rawUrl;
  const dedupeKey = `USER:${userId}:${createHash("sha256").update(url).digest("hex")}`;
  const { count } = await db.job.createMany({
    data: [{ ...details, dedupeKey, ownerId: userId, source, platform: platform ?? link?.platform ?? "OTHER", url }], skipDuplicates: true,
  });
  const job = await db.job.findUniqueOrThrow({ where: { dedupeKey } });
  await db.userJob.createMany({ data: [{ userId, jobId: job.id }], skipDuplicates: true });
  return { job, created: count === 1 };
}
