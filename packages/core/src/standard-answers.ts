import { hasWord } from "./text.ts";

/** Answers the user gives once. An empty value means "ask me". */
export interface StandardAnswers {
  noticePeriodDays: number | null;
  yearsExperience: number | null;
  expectedSalary: string;
  currentSalary: string;
  relocate: string;
  heardFrom: string;
  /** Countries where the user may work without sponsorship. */
  workCountries: string[];
  gender?: string;
  /** Country, for example "India". */
  citizenship?: string;
}

const GENDER: Record<string, string[]> = {
  Female: ["Female", "Woman"], Male: ["Male", "Man"], "Non-binary": ["Non-binary", "Nonbinary"],
  "Prefer not to say": ["Prefer not to say", "Prefer not to disclose", "Decline To Self Identify", "I don't wish to answer", "Prefer not to answer"],
};
/**
 * Gender and citizenship, only when the user saved them and the question asks for exactly that. Returns the wordings that
 * mean the same, best first. `label` is lower case without punctuation.
 */
export function personalAnswers(label: string, { gender, citizenship }: StandardAnswers): string[] {
  if (gender && /^((please )?(select|specify) )?((what is )?your |i identify my )?(gender|sex)( identity)?( as)?( select one)?$/.test(label)) return GENDER[gender] ?? [gender];
  if (!citizenship) return [];
  const indian = citizenship.trim().toLowerCase() === "india";
  if (/^((what is )?your )?((country of )?citizenship|nationality)$/.test(label)) return indian ? ["Indian", "India"] : [citizenship];
  // An Indian citizen cannot hold an OCI card, which is for citizens of other countries.
  if (indian && /^are you (an )?(overseas citizen of india|oci)\b/.test(label)) return ["No"];
  if (indian && /^are you (an indian citizen|a citizen of india)$/.test(label)) return ["Yes"];
  return [];
}

const ALIASES: Record<string, string[]> = {
  "united states": ["us", "u.s", "usa", "united states of america"], usa: ["us", "u.s", "united states"], us: ["u.s", "usa", "united states"],
  "united kingdom": ["uk", "u.k"], uk: ["u.k", "united kingdom"],
};

/**
 * Answers a common question, or returns "" when it is not clearly one of them. `label` is lower case without
 * punctuation. Work permission is only answered when the question names a country the user listed.
 */
export function standardAnswer(label: string, saved: StandardAnswers): string {
  if (label.length > 200) return "";
  const current = /\b(current|present)\b.*\b(ctc|salary|compensation)\b/.test(label);
  const expected = /\b(expected|desired)\b.*\b(ctc|salary|compensation|pay)\b|\b(ctc|salary|compensation|pay) expectations?\b/.test(label);
  const notice = /\bnotice period\b/.test(label);
  const permission = /\b(authori[sz]ed|eligible|permitted|right|authori[sz]ation) to work\b|\bwork authori[sz]ation\b/.test(label);
  const sponsorship = /\b(require|need)\b.*\bsponsor\w*/.test(label);
  const relocate = /\b(willing|open|able) to relocat\w+/.test(label);
  // A question that asks two things at once has no single right answer.
  if ([current, expected, notice, permission, sponsorship, relocate].filter(Boolean).length > 1) return "";

  if (notice) return saved.noticePeriodDays === null ? "" : `${saved.noticePeriodDays} days`;
  if (current) return saved.currentSalary;
  if (expected) return saved.expectedSalary;
  if (relocate) return saved.relocate;
  if (/^how did you (first )?(hear|find|learn|come to know)\b/.test(label)) return saved.heardFrom;
  if (/^(total )?(years of (total |overall )?(work |professional )?experience)$/.test(label)) return saved.yearsExperience === null ? "" : String(saved.yearsExperience);
  if ((permission || sponsorship) && !/\b(not|without)\b/.test(label)) {
    // "us" is only a country after words such as "in the".
    const spaced = label.replace(/(?<!\b(?:the|in|within) )\bus\b/g, "").replace(/\bu s( a)?\b/g, "us").replace(/\bu k\b/g, "uk");
    const listed = saved.workCountries.map((c) => c.trim().toLowerCase()).filter(Boolean).flatMap((c) => [c, ...(ALIASES[c] ?? [])]);
    if (listed.some((country) => hasWord(spaced, country))) return permission ? "Yes" : "No";
  }
  return "";
}
