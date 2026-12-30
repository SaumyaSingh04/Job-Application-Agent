import { convert } from "html-to-text";
import { z } from "zod";
import { inPlaces } from "./role.ts";
import { hasWord } from "./text.ts";

export type SearchSource = "GREENHOUSE" | "LEVER" | "ASHBY" | "ADZUNA";

export interface SearchQuery {
  source: SearchSource;
  board: string | null;
  /** Comma-separated phrases. A job matches when its title has every word of any phrase. */
  keywords: string;
  location: string;
  country: string | null;
}

export interface FoundJob {
  dedupeKey: string;
  title: string;
  company: string;
  location: string;
  remote: boolean | null;
  url: string;
  applyUrl: string | null;
  description: string;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  postedAt: Date | null;
}

export interface SearchResult {
  jobs: FoundJob[];
  /** Set for company boards, which list every open job. Anything missing has closed. */
  board: { keyPrefix: string; openKeys: Set<string> } | null;
}

export interface SourceOptions {
  fetch?: typeof fetch;
  adzuna?: { appId: string; appKey: string } | null;
}

/** `permanent` errors will fail again if retried unchanged. */
export class SourceError extends Error {
  constructor(message: string, readonly permanent: boolean) {
    super(message);
  }
}

export const boardName = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,99}$/, "Enter the board name from the careers page URL.");

export const ADZUNA_COUNTRIES = ["at", "au", "be", "br", "ca", "ch", "de", "es", "fr", "gb", "in", "it", "mx", "nl", "nz", "pl", "sg", "us", "za"] as const;
const ADZUNA_CURRENCY: Record<string, string> = {
  au: "AUD", br: "BRL", ca: "CAD", ch: "CHF", gb: "GBP", in: "INR", mx: "MXN", nz: "NZD", pl: "PLN", sg: "SGD", us: "USD", za: "ZAR",
};

const MAX_BYTES = 40 * 1024 * 1024;
/** Large boards are several megabytes, which takes a while on a slow connection. */
const TIMEOUT = 45 * 1000;

export async function searchJobs(query: SearchQuery, options: SourceOptions = {}): Promise<SearchResult> {
  switch (query.source) {
    case "GREENHOUSE": return greenhouse(query, options);
    case "LEVER": return lever(query, options);
    case "ASHBY": return ashby(query, options);
    case "ADZUNA": return adzuna(query, options);
  }
}

export function htmlToText(html: string): string {
  try {
    return format(html);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    // Absurdly nested markup overflows the converter. One such advert must not fail a whole search.
    return html.replace(/<[^<>]*>/g, " ").replace(/\s+/g, " ").trim();
  }
}

function format(html: string): string {
  return convert(html, {
    wordwrap: false,
    selectors: [
      { selector: "a", options: { ignoreHref: true } },
      { selector: "img", format: "skip" },
      ...["h1", "h2", "h3", "h4", "h5", "h6"].map((selector) => ({ selector, options: { uppercase: false } })),
    ],
  }).replace(/\n{3,}/g, "\n\n").trim();
}

export function matches(job: { title: string; location: string; remote: boolean | null }, query: Pick<SearchQuery, "keywords" | "location">) {
  const title = job.title.toLowerCase();
  const phrases = split(query.keywords);
  const titleOk = !phrases.length || phrases.some((p) => p.split(/\s+/).every((word) => hasWord(title, word)));
  return titleOk && inPlaces(job, query.location);
}

const split = (value: string) => value.toLowerCase().split(",").map((s) => s.trim()).filter(Boolean);

export const httpUrl = z.url({ protocol: /^https?$/ });

export async function getJson<T>(url: URL, schema: z.ZodType<T>, options: SourceOptions, notFound: string): Promise<T> {
  let body: unknown;
  try {
    const response = await (options.fetch ?? fetch)(url, {
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT),
      headers: { accept: "application/json" },
    });
    if (response.status === 404) throw new SourceError(notFound, true);
    if (response.status === 401 || response.status === 403) throw new SourceError(`${url.host} rejected the request. Check the API credentials.`, true);
    if (!response.ok) throw new SourceError(`${url.host} returned HTTP ${response.status}.`, response.status < 500 && response.status !== 429);
    if (Number(response.headers.get("content-length") ?? 0) > MAX_BYTES) throw new SourceError(`${url.host} sent too much data.`, true);
    body = await response.json();
  } catch (error) {
    if (error instanceof SourceError) throw error;
    if (error instanceof Error && error.name === "TimeoutError") throw new SourceError(`${url.host} took too long to respond.`, false);
    // The original error may contain the URL, which can carry API credentials.
    throw new SourceError(`Could not reach ${url.host}.`, false);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new SourceError(`${url.host} returned data in an unexpected format.`, true);
  return parsed.data;
}

function requireBoard(query: SearchQuery) {
  const parsed = boardName.safeParse(query.board);
  if (!parsed.success) throw new SourceError("The search has no valid board name.", true);
  const name = parsed.data;
  return {
    name,
    path: encodeURIComponent(name),
    keyPrefix: `${query.source}:${name.toLowerCase()}:`,
    notFound: `No public ${query.source.toLowerCase()} job board named "${name}".`,
  };
}

const greenhouseSchema = z.object({
  jobs: z.array(z.object({
    id: z.number(),
    title: z.string(),
    absolute_url: httpUrl,
    company_name: z.string().nullish(),
    location: z.object({ name: z.string().nullish() }).nullish(),
    first_published: z.string().nullish(),
    updated_at: z.string().nullish(),
    content: z.string().nullish(),
  })),
});

async function greenhouse(query: SearchQuery, options: SourceOptions): Promise<SearchResult> {
  const board = requireBoard(query);
  const url = new URL(`https://boards-api.greenhouse.io/v1/boards/${board.path}/jobs?content=true`);
  const { jobs } = await getJson(url, greenhouseSchema, options, board.notFound);
  return collect(board, query, jobs, (job) => job.id, (job) => {
    const location = job.location?.name ?? "";
    return {
      title: job.title,
      company: job.company_name || board.name,
      location,
      remote: /\bremote\b/i.test(location) || null,
      url: job.absolute_url,
      applyUrl: job.absolute_url,
      // `content` is HTML that has itself been HTML-escaped.
      description: () => htmlToText(convert(job.content ?? "", { wordwrap: false, preserveNewlines: true })),
      postedAt: date(job.first_published ?? job.updated_at),
    };
  });
}

const leverSchema = z.array(z.object({
  id: z.string(),
  text: z.string(),
  hostedUrl: httpUrl,
  applyUrl: httpUrl.nullish(),
  categories: z.object({ location: z.string().nullish(), allLocations: z.array(z.string()).nullish() }).nullish(),
  createdAt: z.number().nullish(),
  descriptionPlain: z.string().nullish(),
  additionalPlain: z.string().nullish(),
  lists: z.array(z.object({ text: z.string(), content: z.string() })).nullish(),
  workplaceType: z.string().nullish(),
  salaryRange: z.object({ min: z.number().nullish(), max: z.number().nullish(), currency: z.string().nullish(), interval: z.string().nullish() }).nullish(),
}));

async function lever(query: SearchQuery, options: SourceOptions): Promise<SearchResult> {
  const board = requireBoard(query);
  const url = new URL(`https://api.lever.co/v0/postings/${board.path}?mode=json`);
  const jobs = await getJson(url, leverSchema, options, board.notFound);
  return collect(board, query, jobs, (job) => job.id, (job) => ({
    title: job.text,
    company: board.name,
    location: job.categories?.allLocations?.join("; ") || job.categories?.location || "",
    remote: workplace(job.workplaceType),
    url: job.hostedUrl,
    applyUrl: job.applyUrl ?? null,
    description: () => [
      job.descriptionPlain,
      ...(job.lists ?? []).map((list) => `${list.text}\n${htmlToText(`<ul>${list.content}</ul>`)}`),
      job.additionalPlain,
    ].filter(Boolean).join("\n\n").trim(),
    postedAt: date(job.createdAt),
    ...(/year/i.test(job.salaryRange?.interval ?? "") ? salary(job.salaryRange?.min, job.salaryRange?.max, job.salaryRange?.currency) : {}),
  }));
}

const ashbySchema = z.object({
  jobs: z.array(z.object({
    id: z.string(),
    title: z.string(),
    jobUrl: httpUrl,
    applyUrl: httpUrl.nullish(),
    location: z.string().nullish(),
    secondaryLocations: z.array(z.object({ location: z.string() })).nullish(),
    isListed: z.boolean().nullish(),
    isRemote: z.boolean().nullish(),
    workplaceType: z.string().nullish(),
    publishedAt: z.string().nullish(),
    descriptionPlain: z.string().nullish(),
    compensation: z.object({
      summaryComponents: z.array(z.object({
        compensationType: z.string().nullish(),
        interval: z.string().nullish(),
        currencyCode: z.string().nullish(),
        minValue: z.number().nullish(),
        maxValue: z.number().nullish(),
      })).nullish(),
    }).nullish(),
  })),
});

async function ashby(query: SearchQuery, options: SourceOptions): Promise<SearchResult> {
  const board = requireBoard(query);
  const url = new URL(`https://api.ashbyhq.com/posting-api/job-board/${board.path}?includeCompensation=true`);
  const { jobs } = await getJson(url, ashbySchema, options, board.notFound);
  return collect(board, query, jobs.filter((job) => job.isListed !== false), (job) => job.id, (job) => {
    const pay = job.compensation?.summaryComponents?.find((c) => c.compensationType === "Salary" && c.interval === "1 YEAR");
    return {
      title: job.title,
      company: board.name,
      location: [job.location, ...(job.secondaryLocations ?? []).map((l) => l.location)].filter(Boolean).join("; "),
      remote: job.isRemote ?? workplace(job.workplaceType),
      url: job.jobUrl,
      applyUrl: job.applyUrl ?? null,
      description: () => (job.descriptionPlain ?? "").trim(),
      postedAt: date(job.publishedAt),
      ...salary(pay?.minValue, pay?.maxValue, pay?.currencyCode),
    };
  });
}

const adzunaSchema = z.object({
  results: z.array(z.object({
    id: z.coerce.string(),
    title: z.string(),
    description: z.string().nullish(),
    redirect_url: httpUrl,
    created: z.string().nullish(),
    company: z.object({ display_name: z.string().nullish() }).nullish(),
    location: z.object({ display_name: z.string().nullish() }).nullish(),
    salary_min: z.number().nullish(),
    salary_max: z.number().nullish(),
    salary_is_predicted: z.coerce.string().nullish(),
  })),
});

async function adzuna(query: SearchQuery, options: SourceOptions): Promise<SearchResult> {
  if (!options.adzuna) throw new SourceError("Adzuna search needs ADZUNA_APP_ID and ADZUNA_APP_KEY.", true);
  const country = query.country?.toLowerCase() ?? "";
  if (!(ADZUNA_COUNTRIES as readonly string[]).includes(country)) throw new SourceError("Adzuna does not cover this country.", true);

  const found = new Map<string, FoundJob>();
  // Adzuna has no "or" between phrases, so each phrase is a separate request.
  for (const phrase of split(query.keywords).slice(0, 5)) {
    const url = new URL(`https://api.adzuna.com/v1/api/jobs/${country}/search/1`);
    url.search = new URLSearchParams({
      app_id: options.adzuna.appId,
      app_key: options.adzuna.appKey,
      results_per_page: "50",
      what: phrase,
      sort_by: "date",
      ...(query.location ? { where: query.location } : {}),
    }).toString();
    const { results } = await getJson(url, adzunaSchema, options, "Adzuna search was not found.");
    for (const job of results) {
      const dedupeKey = `ADZUNA:${country}:${job.id}`;
      const estimated = job.salary_is_predicted === "1";
      found.set(dedupeKey, {
        dedupeKey,
        title: htmlToText(job.title),
        company: job.company?.display_name || "Unknown company",
        location: job.location?.display_name ?? "",
        remote: null,
        url: job.redirect_url,
        applyUrl: null,
        description: htmlToText(job.description ?? ""),
        postedAt: date(job.created),
        ...salary(estimated ? null : job.salary_min, estimated ? null : job.salary_max, ADZUNA_CURRENCY[country] ?? "EUR"),
      });
    }
  }
  return { jobs: [...found.values()], board: null };
}

type Mapped = Omit<FoundJob, "dedupeKey" | "description" | "salaryMin" | "salaryMax" | "salaryCurrency"> &
  Partial<ReturnType<typeof salary>> & { description: () => string };

function collect<T>(board: { keyPrefix: string }, query: SearchQuery, items: T[], id: (item: T) => string | number, map: (item: T) => Mapped): SearchResult {
  const openKeys = new Set<string>();
  const jobs: FoundJob[] = [];
  for (const item of items) {
    const dedupeKey = `${board.keyPrefix}${id(item)}`;
    openKeys.add(dedupeKey);
    const mapped = map(item);
    // Descriptions are converted only for matching jobs; large boards list hundreds.
    if (matches(mapped, query)) {
      jobs.push({ ...salary(), ...mapped, dedupeKey, title: mapped.title.trim(), description: mapped.description() });
    }
  }
  return { jobs, board: { keyPrefix: board.keyPrefix, openKeys } };
}

export const yearlySalary = salary;
function salary(min?: number | null, max?: number | null, currency?: string | null) {
  const known = min != null || max != null;
  return {
    salaryMin: min == null ? null : Math.round(min),
    salaryMax: max == null ? null : Math.round(max),
    salaryCurrency: known && currency && /^[A-Z]{3}$/.test(currency) ? currency : null,
  };
}

function workplace(type?: string | null): boolean | null {
  if (!type || type === "unspecified") return null;
  return type.toLowerCase() === "remote";
}

export const parseDate = date;
function date(value?: string | number | null): Date | null {
  if (value == null) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}
