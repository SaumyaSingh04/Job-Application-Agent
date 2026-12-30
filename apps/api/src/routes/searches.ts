import { startRun } from "@job-agent/core/runs";
import { ADZUNA_COUNTRIES, boardName } from "@job-agent/core/sources";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { Deps } from "../app.ts";
import { HttpError } from "../errors.ts";
import { requireUser } from "../sessions.ts";

const params = z.object({ id: z.uuid() });
const common = {
  name: z.string().trim().min(1).max(100),
  keywords: z.string().trim().max(300).default(""),
  location: z.string().trim().max(200).default(""),
  enabled: z.boolean().default(true),
};
const body = z.discriminatedUnion("source", [
  z.strictObject({ ...common, source: z.enum(["GREENHOUSE", "LEVER", "ASHBY"]), board: boardName }),
  z.strictObject({ ...common, source: z.literal("ADZUNA"), country: z.enum(ADZUNA_COUNTRIES), keywords: common.keywords.unwrap().min(2) }),
]);
const MAX_SEARCHES = 50;

export const searchRoutes = (deps: Deps): FastifyPluginAsync => async (app) => {
  const { db, queue } = deps;
  app.addHook("onRequest", requireUser(deps));

  const find = async (userId: string, rawParams: unknown) => {
    const search = await db.savedSearch.findFirst({ where: { id: params.parse(rawParams).id, userId } });
    if (!search) throw new HttpError(404, "Search not found.");
    return search;
  };

  app.get("/", async ({ userId }) => db.savedSearch.findMany({ where: { userId }, orderBy: { createdAt: "desc" } }));

  app.post("/", async (request, reply) => {
    const data = body.parse(request.body);
    if ((await db.savedSearch.count({ where: { userId: request.userId } })) >= MAX_SEARCHES) {
      throw new HttpError(409, `You can save up to ${MAX_SEARCHES} searches.`);
    }
    return reply.code(201).send(await db.savedSearch.create({ data: { ...data, userId: request.userId } }));
  });

  app.put("/:id", async (request) => {
    const { id } = await find(request.userId, request.params);
    return db.savedSearch.update({ where: { id }, data: { board: null, country: null, ...body.parse(request.body) } });
  });

  app.delete("/:id", async (request, reply) => {
    const { id } = await find(request.userId, request.params);
    await db.savedSearch.delete({ where: { id } });
    return reply.code(204).send();
  });

  app.post("/:id/run", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
    const { id } = await find(request.userId, request.params);
    return reply.code(202).send(await startRun(db, queue, request.userId, "FINDER", { searchId: id }));
  });
};
