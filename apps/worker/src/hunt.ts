import { AiError, type Ai } from "@job-agent/core/ai";
import { FEEDS, type FeedQuery } from "@job-agent/core/feeds";
import { formUrl, openApplication } from "@job-agent/core/applications";
import { isSameJob } from "@job-agent/core/duplicates";
import type { AgentQueue } from "@job-agent/core/queue";
import { readCandidate } from "@job-agent/core/resume";
import { applicationEmail } from "@job-agent/core/outreach";
import { placeKeywords, roleKeywords, STARTER_BOARDS, wantsRemote } from "@job-agent/core/role";
import { startRun } from "@job-agent/core/runs";
import type { SearchQuery, SearchSource, SourceOptions } from "@job-agent/core/sources";
import type { Hunt, Prisma, PrismaClient } from "@job-agent/db";
import { UnrecoverableError } from "bullmq";
import { z } from "zod";
import { ensureParsed, runMatcher } from "./ai-agents.ts";
import { searchAndSave } from "./finder.ts";

/** Both put jobs on the Apply page. GO is started by the user, DAILY every morning. Neither sends anything. */
export const huntInput = z.object({ hunt: z.enum(["GO", "DAILY"]) });
/** The daily search stops adding jobs when this many from the last three days still wait for a review. */
const MAX_WAITING = 100;
/** Hour of the day, on this computer's clock, from which the daily search runs. */
const MORNING = 7;
/** Emails written per search. Each costs one AI request. */
const EMAILS = 10;
const PARALLEL = 6;
const identity = { id: true, title: true, company: true, location: true } as const;
const DAY = 24 * 60 * 60 * 1000;

export async function runHunt(db: PrismaClient, queue: AgentQueue, ai: Ai, userId: string, input: unknown, options: SourceOptions): Promise<Prisma.InputJsonObject> {
  const mode = huntInput.parse(input).hunt;
  const hunt = await db.hunt.findUnique({ where: { userId } });
  if (!hunt) throw new UnrecoverableError("Choose a role first.");
  const started = new Date();
  // Recorded first so that a failing search is not retried on every sweep.
  await db.hunt.update({ where: { userId }, data: { lastRunAt: started } });

  const note = mode === "GO" ? await completeProfile(db, ai, userId) : "";
  const { jobIds, searched, failed } = await searchEverywhere(db, userId, hunt, options);
  if (!searched) throw new Error("None of the job sources could be reached. Check the internet connection.");
  await runMatcher(db, userId, {});

  const waiting = mode === "DAILY" ? await db.applyItem.count({ where: { userId, status: { in: ["READY", "PREPARING"] }, createdAt: { gt: new Date(started.getTime() - 3 * DAY) }, application: { status: "SAVED", job: { closedAt: null } } } }) : 0;
  const count = mode === "DAILY" ? Math.min(hunt.count, Math.max(0, MAX_WAITING - waiting)) : hunt.count;

  const ranked = await db.userJob.findMany({
    where: {
      userId, jobId: { in: jobIds }, dismissedAt: null, duplicateOf: null, score: { not: null },
      job: { closedAt: null, applications: { none: { userId, OR: [{ status: { not: "SAVED" } }, { applyItem: { isNot: null } }] } } },
    },
    orderBy: [{ score: "desc" }, { createdAt: "desc" }], take: 1000, select: { score: true, breakdown: true, job: { select: { ...identity, source: true, dedupeKey: true, url: true, applyUrl: true, description: true } } },
  });
  // Jobs on other sites stay in the job list. The extension cannot fill in their forms.
  const direct = ranked.filter(({ job }) => formUrl(job));
  // The same job can be advertised more than once. One application is enough, whichever advert it went through.
  const taken = (await db.application.findMany({ where: { userId }, select: { job: { select: identity } } })).map((a) => a.job);
  const best: typeof taken = [];
  for (const { job } of direct) {
    if (best.length === count) break;
    if (![...taken, ...best].some((other) => other.id !== job.id && isSameJob(other, job))) best.push(job);
  }
  if (best.length && hunt.tailor) await parseResumeOnce(db, ai, userId);
  for (const job of best) await prepare(db, queue, userId, job.id, hunt.tailor);
  const emails = await prepareEmails(db, queue, userId, ranked, [...taken, ...best]);
  const total = best.length + emails;
  if (mode === "DAILY" && total) {
    await db.notification.create({ data: { userId, type: "hunt.matches", title: `${total} new ${total === 1 ? "job is" : "jobs are"} ready to apply to`, link: "/apply" } });
  }
  return { found: jobIds.length, prepared: best.length, emails, elsewhere: ranked.length - direct.length, searched, failed: failed.join(", "), note };
}

type Ranked = { score: number | null; breakdown: Prisma.JsonValue; job: { id: string; title: string; company: string; location: string; source: string; dedupeKey: string; url: string; applyUrl: string | null; description: string } };
/** Has an application written for good matches that ask for one by email. The user reads and sends them. Returns how many. */
async function prepareEmails(db: PrismaClient, queue: AgentQueue, userId: string, ranked: Ranked[], taken: { id: string; title: string; company: string; location: string }[]): Promise<number> {
  const [written, profile] = await Promise.all([
    db.outreachEmail.findMany({ where: { userId }, select: { recipient: true } }), db.profile.findUniqueOrThrow({ where: { userId }, select: { blockedEmails: true } }),
  ]);
  const used = new Set([...written.map((e) => e.recipient), ...profile.blockedEmails]);
  let count = 0;
  for (const { score, breakdown, job } of ranked) {
    if (count === EMAILS || (score ?? 0) < 40) break;
    const { data } = z.object({ parts: z.object({ experience: z.number().nullish() }) }).safeParse(breakdown);
    // Like the ticks on the Apply page: not when the job asks for far more years.
    const recipient = formUrl(job) || (data?.parts.experience ?? 100) < 30 ? null : applicationEmail(job.description);
    if (!recipient || used.has(recipient) || taken.some((other) => other.id !== job.id && isSameJob(other, job))) continue;
    used.add(recipient);
    taken.push(job);
    const { application } = await openApplication(db, userId, job.id);
    await db.application.update({ where: { id: application.id }, data: { contacts: [{ email: recipient, kind: "HIRING", source: job.url }] } });
    if (await startRun(db, queue, userId, "APPLICATION", { applicationId: application.id, task: "EMAIL", recipient, batch: "yes" }).then(() => true, () => false)) count++;
  }
  return count;
}

/** Several applications are prepared at once, and each needs the parsed resume. */
async function parseResumeOnce(db: PrismaClient, ai: Ai, userId: string) {
  const resume = await db.resume.findFirst({ where: { userId, isPrimary: true } });
  if (resume) await ensureParsed(db, ai, resume).catch((error: unknown) => { if (!(error instanceof AiError)) throw error; });
}

async function prepare(db: PrismaClient, queue: AgentQueue, userId: string, jobId: string, tailor: boolean) {
  const { application } = await openApplication(db, userId, jobId);
  await db.applyItem.upsert({ where: { applicationId: application.id }, create: { applicationId: application.id, userId, status: tailor ? "PREPARING" : "READY" }, update: {} });
  if (!tailor) return;
  await startRun(db, queue, userId, "APPLICATION", { applicationId: application.id, task: "PREPARE" })
    .catch(() => finishPreparing(db, application.id, "The background queue was unavailable."));
}

/** Makes an application ready for review. With a problem, the user can still send their own resume. */
export const finishPreparing = (db: PrismaClient, applicationId: string, problem = "") =>
  db.applyItem.updateMany({
    where: { applicationId, status: "PREPARING" },
    data: { status: "READY", detail: problem && `Not everything could be written: ${problem}`.slice(0, 1000) },
  });

/** Fills blanks in the profile from the resume. Returns a note for the user when that did not work. */
async function completeProfile(db: PrismaClient, ai: Ai, userId: string): Promise<string> {
  const [profile, resume] = await Promise.all([
    db.profile.findUniqueOrThrow({ where: { userId } }),
    db.resume.findFirst({ where: { userId, isPrimary: true }, select: { text: true } }),
  ]);
  if (!resume || profile.skills.length) return "";
  try {
    const found = await readCandidate(ai, resume.text);
    const links = z.record(z.string(), z.string()).parse(profile.links);
    await db.profile.update({
      where: { userId },
      data: {
        skills: found.skills,
        headline: profile.headline || found.headline, phone: profile.phone || found.phone, location: profile.location || found.location,
        yearsExperience: profile.yearsExperience ?? found.yearsExperience,
        links: { ...Object.fromEntries(Object.entries(found.links).filter(([, url]) => url)), ...links },
      },
    });
    return "";
  } catch (error) {
    if (!(error instanceof AiError)) throw error;
    return `Your resume could not be read automatically: ${error.message} Add your skills in your profile for better matches.`;
  }
}

async function searchEverywhere(db: PrismaClient, userId: string, hunt: Hunt, options: SourceOptions) {
  const keywords = roleKeywords(hunt.role);
  const saved = await db.savedSearch.findMany({ where: { userId, board: { not: null } }, select: { source: true, board: true } });
  const boards = new Map<string, SearchQuery>();
  for (const { source, board } of [...STARTER_BOARDS, ...saved]) {
    boards.set(`${source}:${board!.toLowerCase()}`, { source: source as SearchSource, board, keywords, location: placeKeywords(hunt.location), country: null });
  }
  const queries: (SearchQuery | FeedQuery)[] = [...boards.values()];
  if (wantsRemote(hunt.location)) queries.push(...FEEDS.map((source) => ({ source, keywords, role: hunt.role, country: hunt.country })));
  // Adzuna understands places itself and takes only one.
  if (options.adzuna) queries.push({ source: "ADZUNA", board: null, keywords, location: hunt.location.split(",")[0]!.trim(), country: hunt.country });

  const jobIds = new Set<string>();
  const failed: string[] = [];
  const retried = new Set<SearchQuery | FeedQuery>();
  let searched = 0;
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    for (let query = queries.shift(); query; query = queries.shift()) {
      try {
        const result = await searchAndSave(db, userId, query, options);
        result.jobIds.forEach((id) => jobIds.add(id));
        searched++;
      } catch {
        // Once more at the end, because a short network problem hits several sources at the same time.
        if (!retried.has(query)) { retried.add(query); queries.push(query); continue; }
        failed.push("board" in query && query.board ? query.board : query.source.toLowerCase()); // One source being down must not stop the others.
      }
    }
  }));
  return { jobIds: [...jobIds], searched, failed };
}

/** Queues the daily search for everyone who asked for it: from 7 in the morning, or later when the computer was off then. */
export async function sweepHunts(db: PrismaClient, queue: AgentQueue, now = new Date()) {
  const morning = new Date(now);
  morning.setHours(MORNING, 0, 0, 0);
  // The remote job sites do not say when a job has closed, so one that stopped appearing is taken down.
  await db.job.updateMany({ where: { source: { in: [...FEEDS] }, closedAt: null, updatedAt: { lt: new Date(Date.now() - 14 * DAY) } }, data: { closedAt: new Date() } });
  if (now < morning) return 0;
  const due = await db.hunt.findMany({
    where: { daily: true, OR: [{ lastRunAt: null }, { lastRunAt: { lt: morning } }] },
    orderBy: { lastRunAt: { sort: "asc", nulls: "first" } }, take: 100,
  });
  for (const { userId } of due) await startRun(db, queue, userId, "FINDER", { hunt: "DAILY" });
  return due.length;
}
