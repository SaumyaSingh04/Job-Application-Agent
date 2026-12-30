/** Checks the job source adapters against the live public APIs. Usage: npx tsx scripts/check-sources.ts */
import { searchJobs, type SearchSource } from "../packages/core/src/sources.ts";

const boards: [SearchSource, string][] = [["GREENHOUSE", "stripe"], ["LEVER", "palantir"], ["ASHBY", "ramp"]];
const results = await Promise.allSettled(boards.map(async ([source, board]) => {
  const { jobs, board: listing } = await searchJobs({ source, board, keywords: "engineer", location: "", country: null });
  const job = jobs[0];
  const markup = jobs.filter((j) => /<\/?(p|div|li|h\d)\b|&(lt|gt|amp|nbsp);/i.test(j.description)).length;
  return `${source}: ${listing?.openKeys.size} open, ${jobs.length} matched, ${markup} with leftover markup, ` +
    `${jobs.filter((j) => !j.description).length} without description, first: ${job?.title} | ${job?.location} | ${job?.description.length} chars`;
}));
for (const result of results) console.log(result.status === "fulfilled" ? result.value : `FAILED: ${result.reason}`);
if (results.some((result) => result.status === "rejected")) process.exitCode = 1;
