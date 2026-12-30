import { expect, test } from "vitest";
import { matches, searchJobs, SourceError, type SearchQuery } from "../src/sources.ts";

const query: SearchQuery = { source: "GREENHOUSE", board: "acme", keywords: "", location: "", country: null };
const reply = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;

test("matches whole words in any phrase", () => {
  const job = { title: "Senior C++ Engineer", location: "Pune, India", remote: null };
  const check = (keywords: string, location = "") => matches(job, { keywords, location });
  expect(check("")).toBe(true);
  expect(check("engineer senior")).toBe(true);
  expect(check("designer, c++")).toBe(true);
  expect(check("c")).toBe(false);
  expect(check("engine")).toBe(false);
  expect(check("engineer", "london, india")).toBe(true);
  expect(check("engineer", "remote")).toBe(false);
});

test("decodes Greenhouse descriptions and lists every open key", async () => {
  const job = (id: number, title: string) => ({
    id, title, absolute_url: `https://acme.example/${id}`, company_name: "Acme", location: { name: "Remote - US" },
    first_published: "2026-11-06T10:32:55-05:00", content: "&lt;h2&gt;Role&lt;/h2&gt;&lt;p&gt;R&amp;amp;D &amp;lt;3&lt;/p&gt;",
  });
  const result = await searchJobs({ ...query, keywords: "engineer" }, { fetch: reply({ jobs: [job(1, "Engineer"), job(2, "Chef")] }) });
  expect(result.jobs).toHaveLength(1);
  expect(result.jobs[0]).toMatchObject({ dedupeKey: "GREENHOUSE:acme:1", company: "Acme", remote: true, description: "Role\n\nR&D <3" });
  expect([...result.board!.openKeys]).toEqual(["GREENHOUSE:acme:1", "GREENHOUSE:acme:2"]);
});

test("reads yearly salaries from Ashby and ignores equity", async () => {
  const pay = (compensationType: string, minValue: number | null) => ({ compensationType, interval: "1 YEAR", currencyCode: "GBP", minValue, maxValue: null });
  const result = await searchJobs({ ...query, source: "ASHBY" }, { fetch: reply({ jobs: [{
    id: "a", title: "Dev", jobUrl: "https://jobs.ashbyhq.com/acme/a", isRemote: false,
    compensation: { summaryComponents: [pay("EquityCashValue", null), pay("Salary", 92000.4)] },
  }] }) });
  expect(result.jobs[0]).toMatchObject({ salaryMin: 92000, salaryMax: null, salaryCurrency: "GBP", remote: false });
});

test("separates permanent errors from temporary ones", async () => {
  const failure = (status: number) => searchJobs(query, { fetch: reply({}, status) }).catch((e: SourceError) => e.permanent);
  expect(await failure(404)).toBe(true);
  expect(await failure(429)).toBe(false);
  expect(await failure(503)).toBe(false);
  await expect(searchJobs({ ...query, board: "../secret" })).rejects.toThrow("no valid board name");
  await expect(searchJobs({ ...query, source: "ADZUNA", country: "in" })).rejects.toThrow("ADZUNA_APP_ID");
});

test("never puts Adzuna credentials in an error", async () => {
  const fetch = (async (url: URL) => { throw new Error(`failed: ${url}`); }) as unknown as typeof globalThis.fetch;
  const options = { fetch, adzuna: { appId: "id-1", appKey: "secret-1" } };
  const error = await searchJobs({ ...query, source: "ADZUNA", country: "in", keywords: "dev" }, options).catch((e: Error) => e);
  expect(String(error)).toContain("api.adzuna.com");
  expect(String(error)).not.toContain("secret-1");
});
