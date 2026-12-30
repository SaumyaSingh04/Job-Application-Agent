import type { FastifyPluginAsync } from "fastify";
import type { Deps } from "../app.ts";
import { requireUser } from "../sessions.ts";

const WEEKS = 12;
const REPLIED = ["INTERVIEW", "OFFER", "REJECTED"] as const;
const DAY = 24 * 60 * 60 * 1000;

export const analyticsRoutes = (deps: Deps): FastifyPluginAsync => async (app) => {
  const { db } = deps;
  app.addHook("onRequest", requireUser(deps));

  app.get("/", async ({ userId }) => {
    const now = new Date();
    // Weeks start on Monday, in UTC.
    const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const thisWeek = today - ((now.getUTCDay() + 6) % 7) * DAY;
    const first = new Date(thisWeek - (WEEKS - 1) * 7 * DAY);
    const feed = { userId, dismissedAt: null, job: { closedAt: null } };

    const [byStatus, jobs, strong, applied, answered, recent, usage] = await Promise.all([
      db.application.groupBy({ by: ["status"], where: { userId }, _count: true }),
      db.userJob.count({ where: feed }),
      db.userJob.count({ where: { ...feed, score: { gte: 70 } } }),
      db.application.count({ where: { userId, appliedAt: { not: null } } }),
      // An application that later moved on still counts as having had a reply.
      db.application.count({ where: { userId, appliedAt: { not: null }, OR: [{ status: { in: [...REPLIED] } }, { events: { some: { toStatus: { in: [...REPLIED] } } } }] } }),
      db.application.findMany({ where: { userId, appliedAt: { gte: first } }, select: { appliedAt: true } }),
      db.agentRun.aggregate({ where: { userId, createdAt: { gte: new Date(now.getTime() - 30 * DAY) } }, _sum: { inputTokens: true, outputTokens: true } }),
    ]);

    const weekly = Array.from({ length: WEEKS }, (_, i) => ({ week: new Date(first.getTime() + i * 7 * DAY).toISOString().slice(0, 10), count: 0 }));
    for (const { appliedAt } of recent) {
      const slot = weekly[Math.floor((appliedAt!.getTime() - first.getTime()) / (7 * DAY))];
      if (slot) slot.count++;
    }
    return {
      status: Object.fromEntries((["SAVED", "APPLIED", "INTERVIEW", "OFFER", "REJECTED"] as const).map((s) => [s, byStatus.find((row) => row.status === s)?._count ?? 0])),
      jobs, strongMatches: strong, applied,
      responseRate: applied ? Math.round((answered / applied) * 100) : null,
      weekly,
      aiTokens30d: { input: usage._sum.inputTokens ?? 0, output: usage._sum.outputTokens ?? 0 },
    };
  });
};
