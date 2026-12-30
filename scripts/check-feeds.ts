/** Checks the free remote job APIs against the live services. Usage: npx tsx scripts/check-feeds.ts [role] [country] */
import { FEEDS, searchFeed } from "../packages/core/src/feeds.ts";
import { roleKeywords } from "../packages/core/src/role.ts";

const [role = "Full stack developer", country = "in"] = process.argv.slice(2);
const results = await Promise.allSettled(FEEDS.map(async (source) => {
  const { jobs } = await searchFeed({ source, role, country, keywords: roleKeywords(role) }, {});
  const markup = jobs.filter((j) => /<\/?(p|div|li|h\d)\b|&(lt|gt|amp|nbsp);/i.test(j.description)).length;
  return `${source}: ${jobs.length} matched, ${markup} with leftover markup${jobs.slice(0, 3).map((j) => `\n  ${j.title} | ${j.company} | ${j.location} | ${j.description.length} chars`).join("")}`;
}));
for (const result of results) console.log(result.status === "fulfilled" ? result.value : `FAILED: ${result.reason}`);
if (results.some((result) => result.status === "rejected")) process.exitCode = 1;
