import type { PrismaClient } from "@job-agent/db";

/** Sends one reminder for each application whose follow-up date has arrived. */
export async function sendFollowUps(db: PrismaClient, now = new Date()) {
  const due = await db.application.findMany({
    where: { followUpAt: { lte: now }, status: { in: ["SAVED", "APPLIED", "INTERVIEW"] } },
    include: { job: { select: { title: true, company: true } } },
    take: 500,
  });
  let sent = 0;
  for (const { id, userId, followUpAt, job } of due) {
    sent += await db.$transaction(async (tx) => {
      // Clearing the date claims the reminder, so parallel workers cannot send it twice.
      const { count } = await tx.application.updateMany({ where: { id, followUpAt }, data: { followUpAt: null } });
      if (count) {
        await tx.notification.create({
          data: { userId, type: "application.follow-up", title: `Follow up on ${job.title}`, body: job.company, link: `/applications/${id}` },
        });
      }
      return count;
    });
  }
  return sent;
}
