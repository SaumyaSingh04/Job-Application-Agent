import { expect, test } from "vitest";
import type { Ai } from "../src/ai.ts";
import { fingerprint, formUrl } from "../src/applications.ts";
import { planForm, replan, type FormFacts, type FormField } from "../src/form.ts";
import { readCandidate } from "../src/resume.ts";
import { placeKeywords, roleKeywords } from "../src/role.ts";
import { standardAnswer, type StandardAnswers } from "../src/standard-answers.ts";
import { matches } from "../src/sources.ts";

const saved: StandardAnswers = { noticePeriodDays: 30, yearsExperience: 4, expectedSalary: "18 LPA", currentSalary: "12 LPA", relocate: "Yes", heardFrom: "Job board", workCountries: ["India", "United States"] };

test.each([
  ["notice period", "30 days"], ["current ctc", "12 LPA"], ["what are your salary expectations", "18 LPA"], ["are you willing to relocate to pune", "Yes"],
  ["how did you hear about this job", "Job board"], ["how did you come to know about plane", "Job board"], ["total years of experience", "4"], ["how many years of experience do you have with go", ""],
  ["are you legally authorized to work in the united states", "Yes"], ["are you authorized to work in the u s", "Yes"], ["are you authorized to work in germany", ""],
  ["are you authorized to work in the country of this job", ""], ["will you require visa sponsorship to work in india", "No"], ["will you require sponsorship", ""],
  ["are you authorized to work in india and will you require sponsorship", ""], ["current ctc and expected ctc", ""], ["join us and tell us about your work authorization", ""],
])("answers %j with %j", (label, answer) => expect(standardAnswer(label, saved)).toBe(answer));

const facts: FormFacts = { fullName: "Asha Rao", email: "a@example.com", phone: "1", location: "Pune, India", links: {}, answers: [], standard: saved, resumeFile: null, letterFile: null, letterText: "" };
const field = (label: string, type: FormField["type"], options?: FormField["options"]): FormField => ({ id: label, label, type, required: true, options });

test("saved answers only fill fields that can hold them", () => {
  const yesNo = [{ value: "1", label: "Yes" }, { value: "0", label: "No" }];
  const plan = planForm({ url: "https://a.example", captcha: false, fields: [
    field("Notice Period *", "number"), field("Are you open to relocating?", "radio", yesNo), field("Expected CTC", "number"),
    field("Country✱", "combobox"), field("Gender", "combobox"), field("Expected salary", "select", [{ value: "x", label: "10-20" }]),
  ] }, facts);
  expect(plan.fields.map((f) => f.value)).toEqual(["30", "1", "", "India", "", ""]);
  const edited = { ...plan, fields: plan.fields.map((f) => ({ ...f, value: "changed" })) };
  expect(replan(edited, facts)).toEqual(plan);
});

test("gender and citizenship are filled in only when saved and only for that exact question", () => {
  const options = (...labels: string[]) => labels.map((label) => ({ value: label, label }));
  const fields = [
    field("Gender (Select one)✱", "select", options("Male", "Female", "Prefer not to disclose")), field("Gender Identity", "radio", options("Woman", "Man")), field("I identify my gender as:", "text"),
    field("Are you an Overseas Citizen of India (OCI) cardholder holding a foreign passport?✱", "radio", options("Yes", "No")), field("Nationality", "select", options("American", "Indian")),
    field("I identify as transgender:", "radio", options("Yes", "No")), field("Ethnicity (Select one):", "select", options("Asian")), field("Gender of your manager", "text"),
  ];
  const fill = (standard: StandardAnswers) => planForm({ url: "https://a.example", captcha: false, fields }, { ...facts, standard }).fields.map((f) => f.value);
  expect(fill({ ...saved, gender: "Female", citizenship: "India" })).toEqual(["Female", "Woman", "Female", "No", "Indian", "", "", ""]);
  expect(fill({ ...saved, gender: "Prefer not to say" }).slice(0, 4)).toEqual(["Prefer not to disclose", "", "Prefer not to say", ""]);
  expect(fill(saved)).toEqual(fields.map(() => ""));
});

test("role search finds other spellings but not other roles", () => {
  const keywords = roleKeywords("Full-stack developer");
  const hit = (title: string) => matches({ title, location: "", remote: null }, { keywords, location: "" });
  expect(["Senior Fullstack Engineer", "Full Stack Developer", "Software Engineer, Full-Stack"].map(hit)).toEqual([true, true, true]);
  expect(["Backend Engineer", "Full Stack Recruiter"].map(hit)).toEqual([false, false]);
  expect(placeKeywords("India, Remote")).toMatch(/^india, bengaluru.*remote$/);
});

test("finds the form page and never one on a site that forbids assistants", () => {
  const job = (source: string, url: string, dedupeKey = "") => formUrl({ source, url, applyUrl: null, dedupeKey });
  expect(job("GREENHOUSE", "https://stripe.com/x", "GREENHOUSE:stripe:7")).toBe("https://job-boards.greenhouse.io/embed/job_app?for=stripe&token=7");
  expect(job("LEVER", "https://jobs.lever.co/a/1")).toBe("https://jobs.lever.co/a/1/apply");
  expect(job("ADZUNA", "https://adzuna.in/1")).toBeNull();
  expect(job("MANUAL", "https://www.linkedin.com/jobs/view/123456")).toBeNull();
});

test("the fingerprint changes with every detail, file and destination", () => {
  const all = [
    fingerprint("https://a", facts, ["1", null]), fingerprint("https://b", facts, ["1", null]), fingerprint("https://a", { ...facts, phone: "2" }, ["1", null]),
    fingerprint("https://a", facts, ["2", null]), fingerprint("https://a", { ...facts, standard: { ...saved, expectedSalary: "20 LPA" } }, ["1", null]),
    fingerprint("https://a", { ...facts, answers: [{ question: "q", answer: "a" }] }, ["1", null]), fingerprint("https://a", { ...facts, links: { github: "x" } }, ["1", null]),
  ];
  expect(new Set(all).size).toBe(all.length);
  expect(fingerprint("https://a", { ...facts }, ["1", null])).toBe(all[0]);
});

test("details that are not in the resume are dropped", async () => {
  const ai = { generate: async () => ({ headline: "Dev", phone: "+91 98765 43210", location: "Pune, India", linkedin: "linkedin.com/in/asha", github: "github.com/invented", portfolio: "", skills: ["Go", "Rust"], yearsExperience: 4.04 }) } as unknown as Ai;
  expect(await readCandidate(ai, "Asha\nPune, India\n+91-98765-43210\nhttps://linkedin.com/in/asha\nGo")).toEqual({
    headline: "Dev", phone: "+91 98765 43210", location: "Pune, India", links: { linkedin: "https://linkedin.com/in/asha", github: undefined, portfolio: undefined }, skills: ["Go"], yearsExperience: 4,
  });
  expect((await readCandidate(ai, "Go developer")).phone).toBe("");
});
