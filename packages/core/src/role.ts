import type { SearchSource } from "./sources.ts";
import { hasWord } from "./text.ts";

const JOB_WORDS = ["developer", "engineer", "programmer"];
const INDIA = ["india", "bengaluru", "bangalore", "hyderabad", "pune", "mumbai", "chennai", "gurugram", "gurgaon", "noida", "delhi", "kolkata", "ahmedabad", "jaipur", "kochi", "indore", "coimbatore"];
const USA = ["united states", "usa", "us", "u.s.", "new york", "san francisco", "bay area", "seattle", "austin", "boston", "chicago", "los angeles", "denver", "atlanta", "washington", "mountain view", "palo alto"];
const UK = ["united kingdom", "uk", "england", "scotland", "london", "manchester", "edinburgh", "cambridge", "bristol"];
const UAE = ["united arab emirates", "uae", "dubai", "abu dhabi"];
/** Adverts often name only the city, so a country also stands for its main cities. */
const PLACES: Record<string, string[]> = {
  india: INDIA, "united states": USA, usa: USA, us: USA, america: USA, "united kingdom": UK, uk: UK, england: UK, uae: UAE, "united arab emirates": UAE,
  canada: ["toronto", "vancouver", "montreal", "ottawa", "calgary"], germany: ["berlin", "munich", "hamburg", "frankfurt", "cologne"], ireland: ["dublin", "cork"],
  france: ["paris", "lyon"], netherlands: ["amsterdam", "rotterdam", "utrecht"], australia: ["sydney", "melbourne", "brisbane", "perth"], japan: ["tokyo", "osaka"],
  spain: ["madrid", "barcelona"], poland: ["warsaw", "krakow"], switzerland: ["zurich", "geneva"], sweden: ["stockholm"],
  bangalore: ["bengaluru"], bengaluru: ["bangalore"], gurgaon: ["gurugram"], gurugram: ["gurgaon"], bombay: ["mumbai"], madras: ["chennai"], delhi: ["ncr"], "delhi ncr": ["delhi", "ncr", "noida", "gurugram", "gurgaon"],
};

/** Turns "Full stack developer" into search phrases that also find "Fullstack Engineer". */
export function roleKeywords(role: string): string {
  const phrases = new Set<string>();
  for (const typed of role.toLowerCase().split(",").map((r) => r.replace(/[-/]+/g, " ").replace(/\s+/g, " ").trim()).filter(Boolean)) {
    const word = JOB_WORDS.find((w) => typed.split(" ").includes(w));
    const titles = word ? [typed, ...JOB_WORDS.slice(0, 2).filter((w) => w !== word).map((w) => typed.replace(word, w))] : [typed];
    for (const title of titles) {
      phrases.add(title);
      for (const [spaced, joined] of [["full stack", "fullstack"], ["front end", "frontend"], ["back end", "backend"]] as const) {
        if (title.includes(spaced)) phrases.add(title.replace(spaced, joined));
        if (title.includes(joined)) phrases.add(title.replace(joined, spaced));
      }
    }
  }
  return [...phrases].join(", ");
}

/** Adds other spellings, and the main cities of a country. */
export function placeKeywords(location: string): string {
  const places = location.toLowerCase().split(",").map((p) => p.trim()).filter(Boolean);
  return [...new Set(places.flatMap((place) => [place, ...(PLACES[place] ?? [])]))].join(", ");
}

/**
 * Whether remote jobs suit the chosen places. They do when no place or "remote" was given, or a whole country.
 * Someone who only typed a city wants to work there.
 */
export const wantsRemote = (places: string) => {
  const wanted = places.toLowerCase().split(",").map((p) => p.trim()).filter(Boolean);
  return !wanted.length || wanted.some((place) => place === "remote" || (PLACES[place]?.length ?? 0) > 3);
};

/** True when a job is in one of the comma-separated places, or when none are given. */
export function inPlaces(job: { location: string; remote: boolean | null }, places: string): boolean {
  const wanted = places.toLowerCase().split(",").map((p) => p.trim()).filter(Boolean);
  const location = job.location.toLowerCase();
  return !wanted.length || wanted.some((place) => (place === "remote" && job.remote === true) || hasWord(location, place));
}

/** Company boards searched for everyone. Each one answered on its public API on 2026-12-28. */
export const STARTER_BOARDS: { source: Exclude<SearchSource, "ADZUNA">; board: string }[] = [
  ...["airbnb", "6sense", "fivetran", "glance", "purestorage", "sigmoid", "singlestore", "toast", "zenoti", "zoominfo", "zuora", "asana", "cloudflare", "coinbase", "databricks", "discord", "druva", "elastic", "figma", "gitlab", "groww", "hackerrank", "inmobi", "mongodb",
    "newrelic", "okta", "razorpaysoftwareprivatelimited", "reddit", "robinhood", "rubrik", "samsara", "stripe", "sumologic", "turing", "twilio", "zscaler",
    "nice", "smartsheet", "mongodb", "celonis", "hackerrank", "bitgo", "payoneer", "netradyne",
  ].map((board) => ({ source: "GREENHOUSE" as const, board })),
  ...["cred", "outreach", "fampay", "hevodata", "meesho", "mindtickle", "palantir", "paytm", "zeta", "gohighlevel", "veeva", "brillio-2", "weekdayworks", "smart-working-solutions", "netomi"].map((board) => ({ source: "LEVER" as const, board })),
  ...["atlan", "clickhouse", "ema", "harvey", "lyzr", "openai", "snowflake", "tekion", "composio", "elevenlabs", "linear", "notion", "posthog", "ramp", "replit", "sarvam", "supabase", "zapier", "plane", "smallest", "bolna"].map((board) => ({ source: "ASHBY" as const, board })),
];
