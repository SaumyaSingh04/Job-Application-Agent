import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { Deps } from "../app.ts";
import { HttpError } from "../errors.ts";
import { requireUser } from "../sessions.ts";

export const runRoutes = (deps: Deps): FastifyPluginAsync => async (app) => {
  app.addHook("onRequest", requireUser(deps));

  app.get("/", async ({ userId }) => deps.db.agentRun.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 50 }));

  app.get("/:id", async ({ userId, params }) => {
    const { id } = z.object({ id: z.uuid() }).parse(params);
    const run = await deps.db.agentRun.findFirst({ where: { id, userId } });
    if (!run) throw new HttpError(404, "Run not found.");
    return run;
  });
};
