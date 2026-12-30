import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { Deps } from "../app.ts";
import { requireUser } from "../sessions.ts";

export const notificationRoutes = (deps: Deps): FastifyPluginAsync => async (app) => {
  const { db } = deps;
  app.addHook("onRequest", requireUser(deps));

  app.get("/", async ({ userId }) => {
    const [unread, items] = await Promise.all([
      db.notification.count({ where: { userId, readAt: null } }),
      db.notification.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 50 }),
    ]);
    return { unread, items };
  });

  app.post("/read", async (request, reply) => {
    const { ids } = z.strictObject({ ids: z.array(z.uuid()).max(100).optional() }).parse(request.body ?? {});
    await db.notification.updateMany({ where: { userId: request.userId, readAt: null, ...(ids ? { id: { in: ids } } : {}) }, data: { readAt: new Date() } });
    return reply.code(204).send();
  });
};
