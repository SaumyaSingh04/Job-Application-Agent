import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { Deps } from "../app.ts";
import { rescore } from "../rescore.ts";
import { requireUser } from "../sessions.ts";

const text = (max: number) => z.string().trim().max(max);
const list = z.array(text(100).min(1)).max(100).transform((items) => [...new Set(items)]);
const link = z.url({ protocol: /^https?$/ }).max(500);

const profileBody = z
  .object({
    fullName: text(200),
    headline: text(300),
    phone: text(40),
    location: text(200),
    links: z.object({ linkedin: link, github: link, portfolio: link }).partial().strict(),
    skills: list,
    yearsExperience: z.number().min(0).max(70).nullable(),
    desiredTitles: list,
    desiredLocations: list,
    remoteOnly: z.boolean(),
    minSalary: z.number().int().min(0).max(2_000_000_000).nullable(),
    salaryCurrency: z.string().regex(/^[A-Z]{3}$/).nullable(),
    workAuthorization: text(300),
    expectedSalary: text(100),
    currentSalary: text(100),
    relocate: z.enum(["Yes", "No", ""]),
    heardFrom: text(200),
    extraFacts: text(2000),
    gender: z.enum(["Female", "Male", "Non-binary", "Prefer not to say", ""]),
    citizenship: text(100),
    workCountries: list,
    noticePeriodDays: z.number().int().min(0).max(730).nullable(),
  })
  .partial()
  .strict();

export const profileRoutes = (deps: Deps): FastifyPluginAsync => async (app) => {
  app.addHook("onRequest", requireUser(deps));

  app.get("/", async ({ userId }) => deps.db.profile.findUniqueOrThrow({ where: { userId } }));

  app.patch("/", async ({ userId, body, log }) => {
    const profile = await deps.db.profile.update({ where: { userId }, data: profileBody.parse(body) });
    await rescore(deps, log, userId);
    return profile;
  });
};
