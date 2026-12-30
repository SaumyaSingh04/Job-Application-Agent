import { expect, test } from "vitest";
import { findDuplicates, isSameJob } from "../src/duplicates.ts";
import { openTo, searchFeed, type Feed } from "../src/feeds.ts";
import { findContacts, mergeContacts, applicationEmail } from "../src/outreach.ts";
import { requiredYears, scoreJob } from "../src/match.ts";
import { inPlaces, placeKeywords, wantsRemote } from "../src/role.ts";

const job = (company: string, title: string, location = "", source = "GREENHOUSE", id = company + source) => ({ id, company, title, location, source });

test("recognises the same job on two sites", () => {
  expect(isSameJob(job("Meesho Pvt. Ltd.", "Sr. Full-Stack Engineer", "Bangalore"), job("meesho", "Senior Fullstack Engineer", "Bengaluru, India"))).toBe(true);
  expect(isSameJob(job("Acme", "Dev", "Pune, India"), job("Acme", "Dev", "Delhi, India"))).toBe(false);
  expect(isSameJob(job("Acme", "Dev", "Remote, India"), job("Acme", "Dev", "Pune, India"))).toBe(true);
  expect(isSameJob(job("Acme", "Dev"), job("Acme", "Dev II"))).toBe(false);
  expect(isSameJob(job("Acme", "Dev"), job("Apex", "Dev"))).toBe(false);
});

test("keeps the copy from the company's own page and never merges two openings on one site", () => {
  const copies = findDuplicates([job("Acme", "Dev", "Pune", "HIMALAYAS", "h"), job("Acme Inc", "Dev", "Pune", "LEVER", "l1"), job("Acme", "Dev", "Pune", "LEVER", "l2"), job("Acme", "Dev", "Delhi", "HIMALAYAS", "h2")]);
  expect([...copies]).toEqual([["h", "l1"]]);
});

test("places match whole words, countries include their cities", () => {
  const found = (location: string, places: string, remote: boolean | null = null) => inPlaces({ location, remote }, placeKeywords(places));
  expect(["Pune", "New Delhi", "Bengaluru, KA"].map((l) => found(l, "India"))).toEqual([true, true, true]);
  expect(found("Indianapolis, Indiana", "India")).toBe(false);
  expect(found("Austin, TX", "United States")).toBe(true);
  expect(found("Australia", "US")).toBe(false);
  expect([found("London", "Delhi, London"), found("Paris", "Delhi, London"), found("Berlin", "Remote", true), found("Berlin", "")]).toEqual([true, false, true, true]);
  expect(["", "Delhi", "Delhi, Remote", "India", "Germany"].map(wantsRemote)).toEqual([true, false, true, true, true]);
});

test("remote jobs are kept only when the country may apply", () => {
  expect([[], ["Worldwide"], ["India", "Nepal"], ["APAC"], ["USA"], ["Europe"]].map((r) => openTo(r, "in"))).toEqual([true, true, true, true, false, false]);
  expect(openTo(["USA"], "us")).toBe(true);
});

const replies: Record<Feed, unknown> = {
  HIMALAYAS: { jobs: [
    { guid: "https://himalayas.app/companies/a/jobs/x", title: "Full Stack Developer", companyName: "A", applicationLink: "https://himalayas.app/companies/a/jobs/x", description: "<p>Go &amp; SQL</p>", locationRestrictions: ["India"], minSalary: 10, maxSalary: 20, currency: "USD", salaryPeriod: "annual", pubDate: 1700000000, expiryDate: 9999999999 },
    { guid: "https://himalayas.app/companies/a/jobs/old", title: "Full Stack Developer", companyName: "A", applicationLink: "https://himalayas.app/companies/a/jobs/old", expiryDate: 1 }] },
  REMOTIVE: { jobs: [{ id: 1, url: "https://remotive.com/1", title: "Full-Stack Engineer", company_name: "B", candidate_required_location: "USA" }, { id: 2, url: "https://remotive.com/2", title: "Fullstack Engineer", company_name: "B", candidate_required_location: "Worldwide" }] },
  HACKERNEWS: { hits: [] },
  JOBICY: { jobs: [{ id: 3, url: "https://jobicy.com/3", jobTitle: "Accountant", companyName: "C" }] },
  REMOTEOK: [{ legal: "notice" }, { id: "4", url: "https://remoteok.com/4", position: "Full Stack Developer", company: "D", location: "", salary_min: 0, salary_max: 0 }],
};
test("reads the newest hiring thread, and only posts that someone in the country can take", async () => {
  const post = (id: number, text: string | null) => ({ id, created_at: "2026-12-01T10:00:00Z", text });
  const children = [
    post(1, "Acme (https:&#x2F;&#x2F;acme.example) | Full Stack Developer | REMOTE (India) | 12 LPA<p>We use Go.<p>Apply: send your CV to jobs@acme.example"), post(2, "B | Full Stack Developer | REMOTE (US only) | x"),
    post(3, "C | Full Stack Developer | Onsite | Berlin"), post(4, "D | Full Stack Developer | REMOTE | Full-time<p>You must be based in Canada."), post(5, "E | Accountant | REMOTE | x"),
    post(6, "F | Full Stack Developer | REMOTE | Full-time"), post(7, "Is this still open?"), post(8, null), post(9, "G | Full Stack Developer | REMOTE ([countries]) | x"),
  ];
  const { jobs } = await searchFeed({ source: "HACKERNEWS", role: "Full stack developer", keywords: "full stack developer", country: "in" }, { fetch: async (url) =>
    Response.json(String(url).includes("search_by_date") ? { hits: [{ objectID: "9", title: "Ask HN: Who wants to be hired? (December 2026)" }, { objectID: "10", title: "Ask HN: Who is hiring? (December 2026)" }] } : String(url).endsWith("/items/10") ? { children } : {}) });
  expect(jobs.map((j) => [j.dedupeKey, j.company, j.title, j.location])).toEqual([["HACKERNEWS:1", "Acme", "Full Stack Developer", "REMOTE (India)"], ["HACKERNEWS:6", "F", "Full Stack Developer", "REMOTE"]]);
  expect(applicationEmail(jobs[0]!.description)).toBe("jobs@acme.example");
});

test.each([
  ["Apply: send your CV to careers@a.example", "careers@a.example"], ["Email jobs@a.example with your GitHub", "jobs@a.example"], ["Apply on the site, or email me at sam@a.example.", "sam@a.example"],
  ["If you need an accommodation to complete the application, please contact hr@a.example", null], ["To report recruiting fraud, email jobs@a.example", null],
  ["Questions about the role? Contact: jobs@a.example", null], ["Please email support@a.example to apply", null], ["We were founded by sam@a.example in 2020", null],
])("finds where to apply in: %s", (advert, address) => expect(applicationEmail(advert)).toBe(address));

test("does not offer addresses that help candidates with a disability as contacts", () =>
  expect(findContacts("Send your CV to jobs@a.example. For accommodations, write to people@a.example.", "https://a.example", null).map((c) => c.email)).toEqual(["jobs@a.example"]));

test.each([["HIMALAYAS", ["HIMALAYAS:/companies/a/jobs/x"]], ["REMOTIVE", ["REMOTIVE:2"]], ["JOBICY", []], ["REMOTEOK", ["REMOTEOK:4"]]] as const)("%s", async (source, keys) => {
  const { jobs } = await searchFeed({ source, role: "Full stack developer", keywords: "full stack developer, full stack engineer, fullstack engineer", country: "in" }, { fetch: async () => Response.json(replies[source]) });
  expect(jobs.map((j) => j.dedupeKey)).toEqual(keys);
  // The sites require their own link for applying.
  for (const j of jobs) expect(j).toMatchObject({ applyUrl: null, remote: true, url: expect.stringMatching(/^https:\/\/(himalayas|remotive|remoteok)/) });
  if (source === "HIMALAYAS") expect(jobs[0]).toMatchObject({ description: "Go & SQL", salaryMin: 10, location: "Remote, India" });
  if (source === "REMOTEOK") expect(jobs[0]).toMatchObject({ salaryMin: null, location: "Remote" });
});

test("only finds suitable addresses that are written out", () => {
  const page = "Write to Careers@acme.com, founder.name@acme.com or info@acme.com. no-reply@acme.com privacy@acme.com me@gmail.com logo@2x.png sales@acme.com hr [at] acme.com x@notacme.com jobs@mail.acme.com";
  expect(mergeContacts(findContacts(page, "u", "acme.com")).map((c) => `${c.kind} ${c.email}`)).toEqual(["HIRING careers@acme.com", "HIRING jobs@mail.acme.com", "PERSON founder.name@acme.com", "GENERAL info@acme.com"]);
  expect(findContacts("hiring.acme@gmail.com", "u", null)).toHaveLength(1);
});

test("reads the years an advert asks for, and falls back to the level in the title", () => {
  const years = (title: string, description = "") => requiredYears({ title, description });
  expect([years("Backend Developer", "You have 3-5 years of backend experience. 1+ years experience with Go."), years("Backend Developer", "5+ yrs experience"), years("Senior Engineer", "2+ years of experience"), years("Backend Developer", "At least 4 to 6 years' relevant experience")]).toEqual([3, 5, 2, 4]);
  expect([years("Sr. Backend Engineer"), years("Staff Engineer"), years("Tech Lead"), years("Backend Developer", "Founded 20 years ago. You must be 18 years old."), years("Backend Developer", "25 years of experience as a company")]).toEqual([5, 8, 6, null, null]);
});

test("a job far above the person's experience ranks below a fitting one", () => {
  const profile = { skills: ["Node.js", "Redis"], yearsExperience: 1.5, desiredTitles: ["Backend Developer"], desiredLocations: [], remoteOnly: false };
  const score = (title: string, description: string) => scoreJob(profile, "", { title, location: "", remote: true, description }, null).score!;
  expect(score("Senior Backend Developer", "Node.js, Redis")).toBeLessThan(score("Backend Developer", "Node.js, Redis"));
});
