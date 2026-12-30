export const STATUSES = ["SAVED", "APPLIED", "INTERVIEW", "OFFER", "REJECTED"] as const;
export type Status = (typeof STATUSES)[number];
export const statusLabel = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();

export interface Job {
  id: string; title: string; company: string; location: string; url: string; applyUrl: string | null; platform: string; source: string; remote: boolean | null;
  salaryMin: number | null; salaryMax: number | null; salaryCurrency: string | null; postedAt: string | null; foundAt: string; score: number | null; analyzedAt: string | null;
}
export interface Analysis { summary: string; seniority: string; minYears: number | null; responsibilities: string[]; visaSponsorship: string }
export interface JobDetail extends Job {
  description: string; analysis: Analysis | null;
  breakdown: { basis: "ANALYZED" | "ESTIMATE"; parts: Record<string, number>; matchedSkills: string[]; missingSkills: string[] } | null;
}
export interface Application { id: string; status: Status; notes: string; appliedAt: string | null; followUpAt: string | null; updatedAt: string; job: Job }
export interface Resume { summary: string; skills: string[]; experience: { employer: string; title: string; start: string; end: string; bullets: string[] }[] }
export interface Doc {
  id: string; type: "RESUME" | "COVER_LETTER" | "INTERVIEW_PREP"; version: number; createdAt: string; content: Resume & { paragraphs: string[]; warnings?: string[] };
  report: { before: number | null; after: number | null; missing: string[]; warnings: string[] } | null;
}
export interface ApplicationDetail extends Application {
  job: JobDetail; documents: Doc[]; answers: { id: string; question: string; answer: string; needsUser: boolean }[];
  events: { id: string; fromStatus: Status | null; toStatus: Status; note: string; createdAt: string }[];
}
export interface PlannedField { id: string; label: string; type: string; required: boolean; options?: { value: string; label: string }[]; value: string; origin: string }
export interface FormReview { plan: { url: string; captcha: boolean; fields: PlannedField[] }; planHash: string; missing: string[]; approvedUntil: string | null }
export interface SavedSearch { id: string; name: string; source: string; board: string | null; country: string | null; keywords: string; location: string; enabled: boolean; lastRunAt: string | null }

/** The free job sites ask to be named as the source. */
const SITES: Record<string, string> = { HIMALAYAS: "Himalayas", REMOTEOK: "Remote OK", REMOTIVE: "Remotive", JOBICY: "Jobicy", HACKERNEWS: "Hacker News", ADZUNA: "Adzuna" };
export const siteOf = (source: string): string | undefined => SITES[source];

export const date = (value: string | null) => (value ? new Date(value).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "");
export function salary({ salaryMin, salaryMax, salaryCurrency }: Job) {
  const values = [salaryMin, salaryMax].filter((v): v is number => v !== null).map((v) => v.toLocaleString());
  return values.length ? `${[...new Set(values)].join(" - ")} ${salaryCurrency ?? ""}`.trim() : "";
}
