import { z } from "zod";
import { getJson, httpUrl, htmlToText, matches, parseDate, SourceError, yearlySalary, type FoundJob, type SearchResult, type SourceOptions } from "./sources.ts";

/** Free public APIs for remote jobs. All of them ask for a visible credit and a link to their own page. */
export const FEEDS = ["HIMALAYAS", "REMOTEOK", "REMOTIVE", "JOBICY", "HACKERNEWS"] as const;
export type Feed = (typeof FEEDS)[number];

/** Country names as the feeds write them, and the region that also covers the country. */
const COUNTRIES: Record<string, { name: string; slug: string; region: string[] }> = {
  at: c("Austria", "austria", "eu"), au: c("Australia", "australia", "apac"), be: c("Belgium", "belgium", "eu"), br: c("Brazil", "brazil", "latam"), ca: c("Canada", "canada", "na"),
  ch: c("Switzerland", "switzerland", "eu"), de: c("Germany", "germany", "eu"), es: c("Spain", "spain", "eu"), fr: c("France", "france", "eu"), gb: c("United Kingdom", "uk", "eu"),
  in: c("India", "india", "apac"), it: c("Italy", "italy", "eu"), mx: c("Mexico", "mexico", "latam"), nl: c("Netherlands", "netherlands", "eu"), nz: c("New Zealand", "new-zealand", "apac"),
  pl: c("Poland", "poland", "eu"), sg: c("Singapore", "singapore", "apac"), us: c("United States", "usa", "na"), za: c("South Africa", "south-africa", "africa"),
};
function c(name: string, slug: string, region: "eu" | "apac" | "latam" | "na" | "africa") {
  return { name, slug, region: { eu: ["europe", "emea", "eu"], apac: ["apac", "asia"], latam: ["latam", "latin america", "americas"], na: ["north america", "americas"], africa: ["africa", "emea"] }[region] };
}

export interface FeedQuery { source: Feed; keywords: string; role: string; country: string }

/** Whole feeds change slowly and their owners ask not to load them often. */
const CACHE_TIME = 6 * 60 * 60 * 1000;
const cache = new Map<string, { until: number; value: unknown }>();
async function cached<T>(url: URL, schema: z.ZodType<T>, options: SourceOptions): Promise<T> {
  const hit = cache.get(url.href);
  if (hit && hit.until > Date.now() && !options.fetch) return hit.value as T;
  const value = await getJson(url, schema, options, `${url.host} did not answer as expected.`);
  if (!options.fetch) cache.set(url.href, { until: Date.now() + CACHE_TIME, value });
  return value;
}

/** True when someone in the country may take the job. An empty list means there is no restriction. */
export function openTo(restrictions: string[], country: string): boolean {
  const { name, region } = COUNTRIES[country] ?? { name: "", region: [] };
  const allowed = [name.toLowerCase(), ...(country === "us" ? ["usa", "us"] : country === "gb" ? ["uk"] : []), ...region, "worldwide", "anywhere", "global"].filter(Boolean);
  const listed = restrictions.map((r) => r.trim().toLowerCase()).filter(Boolean);
  return !listed.length || listed.some((r) => allowed.includes(r));
}

const text = z.string().nullish();
const himalayas = z.object({ jobs: z.array(z.object({
  guid: z.string(), title: z.string(), companyName: z.string(), applicationLink: httpUrl, description: text, locationRestrictions: z.array(z.string()).nullish(),
  minSalary: z.number().nullish(), maxSalary: z.number().nullish(), currency: text, salaryPeriod: text, pubDate: z.number().nullish(), expiryDate: z.number().nullish(),
})) });
const remotive = z.object({ jobs: z.array(z.object({ id: z.number(), url: httpUrl, title: z.string(), company_name: z.string(), candidate_required_location: text, publication_date: text, description: text })) });
const jobicy = z.object({ jobs: z.array(z.object({ id: z.number(), url: httpUrl, jobTitle: z.string(), companyName: z.string(), jobGeo: text, pubDate: text, jobDescription: text })).default([]) });
// The first entry is a legal notice instead of a job.
const remoteok = z.array(z.object({ id: z.coerce.string().optional(), url: httpUrl.optional(), position: text, company: text, location: text, date: text, description: text, salary_min: z.number().nullish(), salary_max: z.number().nullish() }));

const threads = z.object({ hits: z.array(z.object({ objectID: z.string(), title: text })) });
const thread = z.object({ children: z.array(z.object({ id: z.number(), created_at: text, text })) });

const ROLE = /engineer|developer|programmer|architect|scientist|devops|full.?stack|back.?end|front.?end|sde\b/i;
const REGION = /\b(us|usa|u\.s\.?|united states|eu|eea|europe\w*|emea|uk|united kingdom|canada|north america|americas?|latam|nyc|sf|bay area|est|edt|et|pst|pt|cst|ct|cet|gmt|utc|australia|apac|asia)\b/i;
const ONLY = /\b(us|usa|u\.s\.|eu|uk|canada|europe)[- ](based|only|citizens?|residents?|persons?)|\b(must|need to) be (based|located|living|authori[sz]ed)|\bcitizenship required/i;
/**
 * Reads one post of the monthly "Who is hiring?" thread. By custom its first line is "Company | Role | Place | ...".
 * Returns null when it does not follow that, or when someone in the country could probably not take the job.
 */
export function readHiringPost(post: string, country: string): { company: string; title: string; place: string } | null {
  const [header = "", ...rest] = post.trim().split("\n");
  const parts = header.split("|").map((p) => p.replace(/\(?https?:\S+/g, "").replace(/\s+/g, " ").trim()).filter(Boolean);
  const [company = ""] = parts;
  const title = parts.slice(1).find((p) => ROLE.test(p));
  // Square brackets are blanks of a template that nobody filled in.
  if (parts.length < 3 || !title || company.length > 100 || /\[[^\]]*\]/.test(parts.slice(2).join())) return null;
  const name = COUNTRIES[country]?.name ?? "";
  const named = new RegExp(`\\b(${name || "worldwide"}|worldwide|world|global(ly)?|anywhere)\\b`, "i").test(header);
  if (!named && (!/\bremote\b/i.test(header) || /\b(on-?site|hybrid)\b/i.test(header) || REGION.test(header) || ONLY.test(rest.join("\n")))) return null;
  const place = parts.find((p) => p !== title && p !== company && /remote|on-?site|hybrid/i.test(p)) ?? "Remote";
  return { company, title: title.slice(0, 200), place: place.slice(0, 100) };
}

type Entry = Omit<FoundJob, "dedupeKey" | "location" | "remote" | "applyUrl" | "description"> & { id: string | number; restrictions: string[]; place?: string; description: () => string };
const plain = { salaryMin: null, salaryMax: null, salaryCurrency: null };

export async function searchFeed(query: FeedQuery, options: SourceOptions): Promise<SearchResult> {
  const country = COUNTRIES[query.country];
  if (!country) throw new SourceError("This country is not supported.", true);
  const entries = await load(query, country.slug, options);
  const jobs = new Map<string, FoundJob>();
  for (const { id, restrictions, place, description, ...entry } of entries) {
    if (!openTo(restrictions, query.country) || !matches({ title: entry.title, location: "", remote: true }, { keywords: query.keywords, location: "" })) continue;
    const dedupeKey = `${query.source}:${id}`;
    jobs.set(dedupeKey, { ...entry, title: entry.title.trim(), dedupeKey, remote: true, applyUrl: null, location: place ?? (restrictions.length > 4 ? `Remote, ${restrictions.length} countries` : ["Remote", ...restrictions].join(", ")), description: description() });
  }
  return { jobs: [...jobs.values()], board: null };
}

async function load({ source, role, country }: FeedQuery, slug: string, options: SourceOptions): Promise<Entry[]> {
  switch (source) {
    case "HIMALAYAS": {
      const pages = await Promise.all([1, 2, 3].map((page) => {
        const url = new URL("https://himalayas.app/jobs/api/search");
        url.search = new URLSearchParams({ q: role.split(",")[0]!.trim(), country: country.toUpperCase(), page: String(page) }).toString();
        return cached(url, himalayas, options);
      }));
      const now = Date.now() / 1000;
      return pages.flatMap((page) => page.jobs).filter((job) => !job.expiryDate || job.expiryDate > now).map((job) => ({
        id: new URL(job.guid, job.applicationLink).pathname, title: job.title, company: job.companyName, url: job.applicationLink, restrictions: job.locationRestrictions ?? [],
        description: () => htmlToText(job.description ?? ""), postedAt: parseDate(job.pubDate ? job.pubDate * 1000 : null),
        ...(job.salaryPeriod === "annual" ? yearlySalary(job.minSalary, job.maxSalary, job.currency) : plain),
      }));
    }
    case "REMOTIVE":
      return (await cached(new URL("https://remotive.com/api/remote-jobs"), remotive, options)).jobs.map((job) => ({
        id: job.id, title: job.title, company: job.company_name, url: job.url, restrictions: (job.candidate_required_location ?? "").split(",").map((r) => r.trim()).filter(Boolean),
        description: () => htmlToText(job.description ?? ""), postedAt: parseDate(job.publication_date), ...plain,
      }));
    case "JOBICY": {
      const url = new URL("https://jobicy.com/api/jobs");
      url.search = new URLSearchParams({ count: "50", geo: slug }).toString();
      // The server already filters by country, and names regions in its own way.
      return (await cached(url, jobicy, options)).jobs.map((job) => ({
        id: job.id, title: htmlToText(job.jobTitle), company: htmlToText(job.companyName), url: job.url, restrictions: [], description: () => htmlToText(job.jobDescription ?? ""), postedAt: parseDate(job.pubDate), ...plain,
      }));
    }
    case "HACKERNEWS": {
      const { hits } = await cached(new URL("https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=10"), threads, options);
      const latest = hits.find((h) => /who is hiring\?/i.test(h.title ?? ""));
      if (!latest) throw new SourceError("The hiring thread was not found.", false);
      const { children } = await cached(new URL(`https://hn.algolia.com/api/v1/items/${encodeURIComponent(latest.objectID)}`), thread, options);
      return children.flatMap((post) => {
        const description = htmlToText(post.text ?? "");
        const job = readHiringPost(description, country);
        return job ? [{
          id: post.id, title: job.title, company: job.company, url: `https://news.ycombinator.com/item?id=${post.id}`, restrictions: [], place: job.place,
          description: () => description, postedAt: parseDate(post.created_at), ...plain,
        }] : [];
      });
    }
    case "REMOTEOK":
      return (await cached(new URL("https://remoteok.com/api"), remoteok, options)).flatMap((job) => (job.id && job.url && job.position ? [{
        id: job.id, title: htmlToText(job.position), company: htmlToText(job.company ?? "") || "Unknown company", url: job.url, restrictions: (job.location ?? "").split(/[,;]/).map((r) => r.trim()).filter((r) => r && !/^remote$/i.test(r)),
        description: () => htmlToText(job.description ?? ""), postedAt: parseDate(job.date),
        // It writes 0 when the salary is unknown.
        ...yearlySalary(job.salary_min || null, job.salary_max || null, "USD"),
      }] : []));
  }
}
