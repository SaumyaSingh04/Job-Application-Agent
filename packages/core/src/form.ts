import { createHash } from "node:crypto";
import { z } from "zod";
import { personalAnswers, standardAnswer, type StandardAnswers } from "./standard-answers.ts";
import { isSensitive } from "./writing.ts";

export const formFieldSchema = z.strictObject({
  id: z.string().min(1).max(300),
  label: z.string().trim().max(2000),
  type: z.enum(["text", "email", "tel", "url", "number", "date", "textarea", "select", "radio", "checkbox", "file", "combobox"]),
  required: z.boolean(),
  options: z.array(z.strictObject({ value: z.string().max(1000), label: z.string().max(1000) })).max(500).optional(),
});
export type FormField = z.infer<typeof formFieldSchema>;

export const formSchema = z.strictObject({
  url: z.url({ protocol: /^https?$/ }).max(2000),
  /** When true the user must press the site's own submit button. */
  captcha: z.boolean(),
  fields: z.array(formFieldSchema).min(1).max(200)
    .refine((fields) => new Set(fields.map((f) => f.id)).size === fields.length, "Field ids must be unique."),
});
export type DetectedForm = z.infer<typeof formSchema>;

const plannedFieldSchema = formFieldSchema.extend({
  /** For file fields: "resume:<id>" or "document:<id>". For checkboxes: "true" or "". */
  value: z.string(),
  origin: z.enum(["PROFILE", "ANSWER", "DOCUMENT", "USER", "NONE"]),
});
export type PlannedField = z.infer<typeof plannedFieldSchema>;
export const formPlanSchema = formSchema.omit({ fields: true }).extend({ fields: z.array(plannedFieldSchema) });
export type FormPlan = z.infer<typeof formPlanSchema>;

export interface FormFacts {
  fullName: string; email: string; phone: string; location: string;
  links: { linkedin?: string; github?: string; portfolio?: string };
  answers: { question: string; answer: string }[];
  standard?: StandardAnswers;
  /** File references, best first. */
  resumeFile: string | null;
  letterFile: string | null;
  letterText: string;
}

/** Builds the plan again from the same form, so that nothing but the given facts can be in it. */
export const replan = (plan: FormPlan, facts: FormFacts): FormPlan =>
  planForm({ ...plan, fields: plan.fields.map(({ value: _value, origin: _origin, ...field }) => field) }, facts);

export function planForm(form: DetectedForm, facts: FormFacts): FormPlan {
  return { ...form, fields: form.fields.map((field) => ({ ...field, ...fill(field, facts) })) };
}

function fill(field: FormField, facts: FormFacts): Pick<PlannedField, "value" | "origin"> {
  const label = normalize(field.label);
  const answer = facts.answers.find((a) => a.answer && normalize(a.question) === label)?.answer;
  if (answer) return known(field, answer, "ANSWER");
  if (facts.standard && !["file", "checkbox"].includes(field.type)) {
    for (const wording of personalAnswers(label, facts.standard)) {
      const personal = known(field, wording, "PROFILE");
      if (personal.value) return personal;
    }
  }
  if (isSensitive(field.label)) return EMPTY;

  if (field.type === "file") {
    if (/cover letter/.test(label)) return known(field, facts.letterFile, "DOCUMENT");
    if (/\b(resume|cv|curriculum vitae)\b/.test(label)) return known(field, facts.resumeFile, "DOCUMENT");
    return EMPTY;
  }
  if (field.type === "checkbox") return EMPTY;
  const standard = facts.standard && standardAnswer(label, facts.standard);
  if (standard) return known(field, field.type === "number" ? standard.replace(/ days$/, "") : standard, "PROFILE");
  if (field.type === "radio") return EMPTY;
  if (field.type === "textarea") return /^cover letter\b/.test(label) ? known(field, facts.letterText, "DOCUMENT") : EMPTY;

  const [first = "", ...rest] = facts.fullName.trim().split(/\s+/);
  const rules: [RegExp, string | undefined][] = [
    [/^(first|given) name\b/, first],
    [/^(last|family) name\b|^surname\b/, rest.join(" ")],
    [/^(full |your |legal )?name$/, facts.fullName],
    [/^(your )?e ?mail( address)?$/, facts.email],
    [/^(your )?(phone|mobile|telephone|contact)( number)?$/, facts.phone],
    [/^country$/, facts.location.includes(",") ? facts.location.split(",").at(-1)?.trim() : undefined],
    [/^((the )?(link|url) to )?(your |my )?linkedin\b|\blinkedin (profile )?(link|url)\b/, facts.links.linkedin],
    [/^((the )?(link|url) to )?(your |my )?github\b|\bgithub (profile )?(link|url)\b/, facts.links.github],
    [/^(portfolio|website|personal website|personal site)\b/, facts.links.portfolio],
    [/^(current )?(location|city)\b( city)?$/, facts.location],
  ];
  return known(field, rules.find(([pattern]) => pattern.test(label))?.[1], "PROFILE");
}

const EMPTY = { value: "", origin: "NONE" } as const;

function known(field: FormField, value: string | null | undefined, origin: PlannedField["origin"]) {
  if (!value) return EMPTY;
  const valid = coerce(field, value);
  return valid === null ? EMPTY : { value: valid, origin };
}

/** Fits a value to the field, or returns null when the field cannot hold it. */
function coerce(field: FormField, value: string): string | null {
  if (field.type === "checkbox") return value === "true" || value === "" ? value : null;
  if (field.type === "file") return value === "" || /^(resume|document):[0-9a-f-]{36}$/.test(value) ? value : null;
  if (field.type === "number" && value && !/^-?\d+(\.\d+)?$/.test(value)) return null;
  if (value && field.options && (field.type === "select" || field.type === "radio")) {
    const wanted = normalize(value);
    return field.options.find((o) => o.value === value || normalize(o.label) === wanted)?.value ?? null;
  }
  return value;
}

/** Applies the user's edits. Returns null if a value does not fit its field. */
export function editPlan(plan: FormPlan, values: Record<string, string>): FormPlan | null {
  const fields: PlannedField[] = [];
  const unknown = new Set(Object.keys(values));
  for (const field of plan.fields) {
    const edit = values[field.id];
    unknown.delete(field.id);
    if (edit === undefined || edit === field.value) { fields.push(field); continue; }
    const value = coerce(field, edit);
    if (value === null) return null;
    fields.push({ ...field, value, origin: value ? "USER" : "NONE" });
  }
  return unknown.size ? null : { ...plan, fields };
}

export const missingFields = (plan: FormPlan) => plan.fields.filter((f) => f.required && !f.value).map((f) => f.label || f.id);

/** Empty fields that can be answered from the resume and profile. Sensitive questions and tick boxes are the person's own. */
export const openQuestions = (plan: FormPlan) => plan.fields.filter((f) =>
  !f.value && f.label.length >= 3 && f.label.length <= 1000 && !isSensitive(f.label) &&
  (["text", "textarea", "number", "select", "radio"].includes(f.type) || (f.type === "combobox" && f.required))).slice(0, 30);

/** Identifies the exact content to be submitted, including the content of attached files. */
export function hashPlan(applicationId: string, plan: FormPlan, fileDigests: Record<string, string>): string {
  const content = [applicationId, plan.url, plan.captcha, plan.fields.map((f) => [f.id, f.label, f.type, f.value, f.type === "file" && f.value ? fileDigests[f.value] : null])];
  return createHash("sha256").update(JSON.stringify(content)).digest("hex");
}

const normalize = (text: string) => text.toLowerCase().replace(/\((?:required|optional)\)/g, "").replace(/[^\p{L}\p{N}+#]+/gu, " ").trim();
