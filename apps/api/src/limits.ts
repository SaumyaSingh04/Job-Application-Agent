import type { Prisma } from "@job-agent/db";
import { HttpError } from "./errors.ts";

export const DAILY_APPLICATIONS = 100;
export const DAILY_EMAILS = 20;
export const dayAgo = () => new Date(Date.now() - 24 * 60 * 60 * 1000);

/** Applications sent, filled in or approved in the last 24 hours. */
export function usedToday(db: Prisma.TransactionClient, userId: string, except: string[] = []) {
  const [since, now] = [dayAgo(), new Date()];
  return db.application.count({
    where: {
      userId, id: { notIn: except },
      OR: [
        { appliedAt: { gte: since } },
        { applyItem: { status: { in: ["SUBMITTED", "NEEDS_USER"] }, fingerprint: { not: null }, updatedAt: { gte: since } } },
        { applyItem: { status: { in: ["QUEUED", "WORKING"] }, expiresAt: { gt: now } } },
        { approvals: { some: { OR: [{ consumedAt: { gte: since } }, { consumedAt: null, expiresAt: { gt: now } }] } } },
      ],
    },
  });
}

/** Checks the daily limit. Call it inside the transaction that approves, so that two requests cannot both use the last place. */
export async function reserveApplications(tx: Prisma.TransactionClient, userId: string, ids: string[]) {
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
  const left = DAILY_APPLICATIONS - (await usedToday(tx, userId, ids));
  if (ids.length > left) throw new HttpError(409, `You can apply to ${DAILY_APPLICATIONS} jobs in 24 hours, and ${Math.max(0, left)} are left.`);
}
