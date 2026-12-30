import { expect, test } from "vitest";
import type { JobAnalysis } from "../src/analysis.ts";
import { scoreJob } from "../src/match.ts";

const profile = { skills: ["TypeScript", "Go"], yearsExperience: 3, desiredTitles: ["Backend Engineer"], desiredLocations: ["Pune"], remoteOnly: false };
const job = { title: "Senior Backend Engineer", location: "Pune, India", remote: null, description: "We use TypeScript." };
const skill = (name: string, required: boolean, aliases: string[] = []) => ({ name, required, aliases });
const analysis = (over: Partial<JobAnalysis> = {}): JobAnalysis => ({
  summary: "", seniority: "SENIOR", minYears: 6, responsibilities: [], visaSponsorship: "NOT_STATED",
  skills: [skill("TypeScript", true), skill("PostgreSQL", true, ["Postgres"]), skill("Rust", true), skill("Java", false)], ...over,
});

test("weights required skills double and accepts aliases", () => {
  const { score, breakdown } = scoreJob(profile, "Ran Postgres and JavaScript apps", job, analysis());
  expect(breakdown.parts).toEqual({ skills: 57, experience: 50, title: 100, location: 100 });
  expect(breakdown).toMatchObject({ basis: "ANALYZED", matchedSkills: ["TypeScript", "PostgreSQL"], missingSkills: ["Rust", "Java"] });
  expect(score).toBe(53); // (57*60 + 50*15 + 100*15 + 100*10) / 100, less 20% for having half of the years
});

test("estimates from the text without an analysis", () => {
  const { score, breakdown } = scoreJob(profile, "", job, null);
  expect(breakdown).toMatchObject({ basis: "ESTIMATE", parts: { skills: 50, experience: 60, title: 100, location: 100 }, matchedSkills: ["TypeScript"] });
  expect(score).toBe(54); // "Senior" counts as five years
});

test("gives no score when only the location is known", () => {
  expect(scoreJob({ ...profile, skills: [], desiredTitles: [] }, "", job, null).score).toBeNull();
});

test("respects remote-only and leaves unknown out", () => {
  const remote = { ...profile, remoteOnly: true };
  expect(scoreJob(remote, "", { ...job, remote: false }, null).breakdown.parts.location).toBe(0);
  expect(scoreJob(remote, "", job, null).breakdown.parts.location).toBeUndefined();
});
