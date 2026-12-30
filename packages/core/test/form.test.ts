import { expect, test } from "vitest";
import { editPlan, hashPlan, missingFields, planForm, type FormFacts, type FormField } from "../src/form.ts";

const RESUME = "resume:00000000-0000-4000-8000-000000000001";
const facts: FormFacts = {
  fullName: "Asha K Rao", email: "a@example.com", phone: "+91 1", location: "Pune", links: { linkedin: "https://linkedin.com/in/a" },
  answers: [{ question: "Notice period?", answer: "30 days" }, { question: "Gender", answer: "Female" }], resumeFile: RESUME, letterFile: null, letterText: "Dear team",
};
let n = 0;
const field = (label: string, type: FormField["type"] = "text", over: Partial<FormField> = {}): FormField => ({ id: `f${n++}`, label, type, required: true, ...over });
const plan = (...fields: FormField[]) => planForm({ url: "https://a.example/apply", captcha: false, fields }, facts);
const value = (f: FormField) => { const [p] = plan(f).fields; return [p!.value, p!.origin]; };

test.each<[string, FormField["type"], string, string]>([
  ["First Name *", "text", "Asha", "PROFILE"], ["Last name", "text", "K Rao", "PROFILE"], ["Email address", "email", "a@example.com", "PROFILE"],
  ["LinkedIn Profile", "url", "https://linkedin.com/in/a", "PROFILE"], ["Your Linkedin profile link.", "text", "https://linkedin.com/in/a", "PROFILE"],
  ["Did you find us on LinkedIn?", "text", "", "NONE"], ["Resume/CV *", "file", RESUME, "DOCUMENT"], ["Cover Letter", "textarea", "Dear team", "DOCUMENT"],
  ["Notice period? (required)", "text", "30 days", "ANSWER"], ["Company name", "text", "", "NONE"], ["Manager's email", "email", "", "NONE"],
  ["I agree to the terms", "checkbox", "", "NONE"], ["Disability status", "text", "", "NONE"],
])("fills %s", (label, type, expected, origin) => expect(value(field(label, type))).toEqual([expected, origin]));

test("uses only options that exist", () => {
  const options = [{ value: "1", label: "Female" }, { value: "2", label: "Male" }];
  expect(value(field("Gender", "select", { options }))).toEqual(["1", "ANSWER"]);
  expect(value(field("Gender", "select", { options: options.slice(1) }))).toEqual(["", "NONE"]);
});

test("validates edits and lists missing fields", () => {
  const p = plan(field("Why?", "textarea"), field("Resume", "file"), field("Nickname", "text", { required: false }));
  const [why, file] = p.fields;
  expect(missingFields(p)).toEqual(["Why?"]);
  expect(missingFields(editPlan(p, { [why!.id]: "Because" })!)).toEqual([]);
  expect(editPlan(p, { [file!.id]: "../../etc/passwd" })).toBeNull();
  expect(editPlan(p, { other: "x" })).toBeNull();
});

test("the hash covers values, labels, address and file content", () => {
  const p = plan(field("Resume", "file"), field("Email", "email"));
  const base = hashPlan("a", p, { [RESUME]: "d1" });
  const change = (over: object) => ({ ...p, fields: p.fields.map((f, i) => (i === 1 ? { ...f, ...over } : f)) });
  const variants = [
    hashPlan("b", p, { [RESUME]: "d1" }), hashPlan("a", p, { [RESUME]: "d2" }), hashPlan("a", { ...p, url: "https://evil.example" }, { [RESUME]: "d1" }),
    hashPlan("a", change({ value: "x" }), { [RESUME]: "d1" }), hashPlan("a", change({ label: "x" }), { [RESUME]: "d1" }),
  ];
  expect(new Set([base, ...variants]).size).toBe(6);
  expect(hashPlan("a", p, { [RESUME]: "d1" })).toBe(base);
});
