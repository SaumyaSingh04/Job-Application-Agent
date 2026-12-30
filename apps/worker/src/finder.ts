import { searchFeed, type FeedQuery } from "@job-agent/core/feeds";
import { searchJobs, SourceError, type SearchQuery, type SearchSource, type SourceOptions } from "@job-agent/core/sources";
import type { PrismaClient } from "@job-agent/db";
import { UnrecoverableError } from "bullmq";
import { z } from "zod";

const inputSchema = z.object({ searchId: z.uuid() });
const SEARCHABLE: readonly string[] = ["GREENHOUSE", "LEVER", "ASHBY", "ADZUNA"];

export async function runFinder(db: PrismaClient, userId: string, input: unknown, options: SourceOptions) {
  const { searchId } = inputSchema.parse(input);
  const search = await db.savedSearch.findFirst({ where: { id: searchId, userId } });
  if (!search) throw new UnrecoverableError("This search no longer exists.");
  if (!SEARCHABLE.includes(search.source)) throw new UnrecoverableError("This source cannot be searched automatically.");

  // Recorded before the request so that a failing search is not retried on every sweep.
  await db.savedSearch.update({ where: { id: search.id }, data: { lastRunAt: new Date() } });
  const { found, added, closed } = await searchAndSave(db, userId, { ...search, source: search.source as SearchSource }, options).catch((error: unknown) => {
    if (error instanceof SourceError && error.permanent) throw new UnrecoverableError(error.message);
    throw error;
  });

  if (added > 0) {
    await db.notification.create({
      data: { userId, type: "jobs.found", title: `${added} new ${added === 1 ? "job" : "jobs"} from "${search.name}"`, link: "/jobs" },
    });
  }
  return { found, added, closed };
}

/** Runs one search and adds the results to the user's feed. */
export async function searchAndSave(db: PrismaClient, userId: string, query: SearchQuery | FeedQuery, options: SourceOptions) {
  const { jobs, board } = await ("role" in query ? searchFeed(query, options) : searchJobs(query, options));
  const jobIds: string[] = [];
  let added = 0;
  for (const { dedupeKey, ...job } of jobs) {
    const previous = await db.job.findUnique({ where: { dedupeKey }, select: { description: true, title: true } });
    const changed = previous && (previous.description !== job.description || previous.title !== job.title);
    const saved = await db.job.upsert({
      where: { dedupeKey },
      create: { ...job, dedupeKey, source: query.source, platform: query.source === "ADZUNA" ? "ADZUNA" : "role" in query ? "OTHER" : "COMPANY" },
      update: { ...job, closedAt: null, ...(changed ? { analyzedAt: null } : {}) },
    });
    const { count } = await db.userJob.createMany({ data: [{ userId, jobId: saved.id }], skipDuplicates: true });
    added += count;
    jobIds.push(saved.id);
  }

  const closed = board ? await closeMissing(db, board) : 0;
  return { jobIds, found: jobs.length, added, closed };
}

async function closeMissing(db: PrismaClient, board: { keyPrefix: string; openKeys: Set<string> }) {
  const known = await db.job.findMany({
    where: { dedupeKey: { startsWith: board.keyPrefix }, closedAt: null },
    select: { id: true, dedupeKey: true },
  });
  // Checked again here because "_" in a board name is a wildcard in SQL LIKE.
  const gone = known.filter((job) => job.dedupeKey.startsWith(board.keyPrefix) && !board.openKeys.has(job.dedupeKey));
  if (gone.length) await db.job.updateMany({ where: { id: { in: gone.map((job) => job.id) } }, data: { closedAt: new Date() } });
  return gone.length;
}
