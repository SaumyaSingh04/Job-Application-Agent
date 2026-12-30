export interface JobIdentity { title: string; company: string; location: string }

/** Words that say nothing about which company it is, or which city. */
const COMPANY_NOISE = /\b(inc|incorporated|llc|llp|ltd|limited|pvt|private|plc|gmbh|corp|corporation|co|company|the)\b/g;
const PLACE_NOISE = new Set(["india", "united", "states", "usa", "us", "uk", "kingdom", "remote", "hybrid", "onsite", "office", "or", "and", "in", "city", "area", "region"]);
const SPELLINGS: Record<string, string> = { bangalore: "bengaluru", gurgaon: "gurugram", bombay: "mumbai" };

const words = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}+#]+/gu, " ").trim();
const companyKey = (name: string) => { const plain = words(name); return (plain.replace(COMPANY_NOISE, " ").trim() || plain).replace(/ +/g, ""); };
const titleKey = (title: string) => words(title).replace(/\bsr\b/g, "senior").replace(/\bjr\b/g, "junior").replace(/\bfullstack\b/g, "full stack").replace(/\bfrontend\b/g, "front end").replace(/\bbackend\b/g, "back end");
const cities = (location: string) => words(location).split(" ").filter((w) => w.length > 2 && !PLACE_NOISE.has(w)).map((w) => SPELLINGS[w] ?? w);

export const sameJobKey = (job: JobIdentity) => `${companyKey(job.company)}|${titleKey(job.title)}`;

/** The same company and title, unless the adverts clearly name different places. */
export function isSameJob(a: JobIdentity, b: JobIdentity): boolean {
  if (sameJobKey(a) !== sameJobKey(b)) return false;
  const [first, second] = [cities(a.location), cities(b.location)];
  return !first.length || !second.length || first.some((city) => second.includes(city));
}

/** Company pages first, because their forms can be filled in. */
const PREFERENCE = ["GREENHOUSE", "LEVER", "ASHBY", "MANUAL", "EMAIL_ALERT", "HACKERNEWS", "HIMALAYAS", "REMOTIVE", "JOBICY", "REMOTEOK", "ADZUNA"];

/** Finds copies of one job on different sources. Returns the copy's id and the id of the one to keep. */
export function findDuplicates(jobs: (JobIdentity & { id: string; source: string })[]): Map<string, string> {
  const groups = new Map<string, typeof jobs>();
  for (const job of jobs) groups.set(sameJobKey(job), [...(groups.get(sameJobKey(job)) ?? []), job]);
  const copies = new Map<string, string>();
  for (const group of groups.values()) {
    const kept: typeof jobs = [];
    for (const job of group.sort((a, b) => PREFERENCE.indexOf(a.source) - PREFERENCE.indexOf(b.source) || a.id.localeCompare(b.id))) {
      // Two adverts on one source are separate openings.
      const original = kept.find((other) => other.source !== job.source && isSameJob(other, job));
      if (original) copies.set(job.id, original.id);
      else kept.push(job);
    }
  }
  return copies;
}
