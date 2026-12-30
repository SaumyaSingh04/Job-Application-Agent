import type { JobAnalysis } from "./analysis.ts";
import { roleKeywords } from "./role.ts";
import { hasWord } from "./text.ts";

export interface MatchProfile {
  skills: string[];
  yearsExperience: number | null;
  desiredTitles: string[];
  desiredLocations: string[];
  remoteOnly: boolean;
}

export interface MatchJob {
  title: string;
  location: string;
  remote: boolean | null;
  description: string;
}

export interface MatchBreakdown {
  /** ANALYZED uses AI-extracted requirements. ESTIMATE only looks for the user's skills in the text. */
  basis: "ANALYZED" | "ESTIMATE";
  /** Each part is a percentage. Parts with too little information are left out. */
  parts: Partial<Record<Part, number>>;
  matchedSkills: string[];
  missingSkills: string[];
}

type Part = "skills" | "experience" | "title" | "location";
const WEIGHTS: Record<Part, number> = { skills: 60, experience: 15, title: 15, location: 10 };
/** An advert rarely names every skill a person has, so this many hits counts as full marks. */
const ESTIMATE_FULL_MARKS = 6;

/** Typical years for a level named in a title, used when the advert gives no number. */
const LEVELS: [RegExp, number][] = [[/\b(staff|principal|architect|head|director|vp)\b/i, 8], [/\b(lead|manager)\b/i, 6], [/\b(senior|sr|iii|iv)\b/i, 5]];

/** Years of experience an advert asks for, or null when it does not say. */
export function requiredYears(job: Pick<MatchJob, "title" | "description">): number | null {
  // The first number is normally the main requirement. Higher ones tend to describe the company.
  const stated = [...job.description.matchAll(/\b(\d{1,2})\s*(?:\+|plus)?\s*(?:(?:-|–|to)\s*\d{1,2}\s*\+?\s*)?(?:years?|yrs?)\b[^.\n]{0,60}?\bexperience\b/gi)].map((m) => Number(m[1])).find((n) => n > 0 && n <= 15);
  return stated ?? LEVELS.find(([level]) => level.test(job.title))?.[1] ?? null;
}

/** Scores a job in code, so the same inputs always give the same percentage. */
export function scoreJob(profile: MatchProfile, resumeText: string, job: MatchJob, analysis: JobAnalysis | null): { score: number | null; breakdown: MatchBreakdown } {
  const candidate = `${profile.skills.join("\n")}\n${resumeText}`.toLowerCase();
  const parts: MatchBreakdown["parts"] = {};
  let matchedSkills: string[] = [];
  let missingSkills: string[] = [];

  if (analysis?.skills.length && candidate.trim()) {
    let earned = 0;
    let possible = 0;
    for (const skill of analysis.skills) {
      const weight = skill.required ? 2 : 1;
      const found = [skill.name, ...skill.aliases].some((name) => name.trim() && hasWord(candidate, name.trim().toLowerCase()));
      possible += weight;
      if (found) earned += weight;
      (found ? matchedSkills : missingSkills).push(skill.name);
    }
    parts.skills = percent(earned / possible);
  } else if (!analysis && profile.skills.length && job.description) {
    const advert = `${job.title}\n${job.description}`.toLowerCase();
    matchedSkills = profile.skills.filter((skill) => hasWord(advert, skill.toLowerCase()));
    parts.skills = percent(matchedSkills.length / Math.min(profile.skills.length, ESTIMATE_FULL_MARKS));
  }

  const years = analysis?.minYears || requiredYears(job);
  if (years && profile.yearsExperience !== null) parts.experience = percent(profile.yearsExperience / years);

  if (profile.desiredTitles.length) {
    const title = job.title.toLowerCase();
    parts.title = percent(Math.max(...profile.desiredTitles.flatMap((wanted) => roleKeywords(wanted).split(", ")).map((wanted) => {
      const words = wanted.split(/[\s,/]+/).filter(Boolean);
      return words.length ? words.filter((word) => hasWord(title, word)).length / words.length : 0;
    })));
  }

  const location = job.location.toLowerCase();
  if (profile.remoteOnly) {
    if (job.remote !== null) parts.location = job.remote ? 100 : 0;
  } else if (profile.desiredLocations.length && (location || job.remote)) {
    const near = profile.desiredLocations.some((place) => hasWord(location, place.toLowerCase()));
    parts.location = near || job.remote ? 100 : 0;
  }

  const breakdown: MatchBreakdown = { basis: analysis ? "ANALYZED" : "ESTIMATE", parts, matchedSkills, missingSkills };
  // Location or years alone say too little about fit to show a percentage.
  if (parts.skills === undefined && parts.title === undefined) return { score: null, breakdown };
  const known = Object.entries(parts) as [Part, number][];
  const total = known.reduce((sum, [part]) => sum + WEIGHTS[part], 0);
  const score = known.reduce((sum, [part, value]) => sum + WEIGHTS[part] * value, 0) / total;
  // Matching skills do not make up for missing years, so a shortfall also lowers the total, by up to 40%.
  return { score: Math.round(score * (0.6 + 0.004 * (parts.experience ?? 100))), breakdown };
}

const percent = (ratio: number) => Math.round(Math.min(1, Math.max(0, ratio)) * 100);
