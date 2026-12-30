import { AlignmentType, Document, HeadingLevel, LevelFormat, Packer, Paragraph, TextRun } from "docx";
import { z } from "zod";
import type { Ai } from "./ai.ts";
import type { JobAnalysis } from "./analysis.ts";
import { hasWord } from "./text.ts";

export const parsedResumeSchema = z.object({
  summary: z.string(),
  skills: z.array(z.string()),
  experience: z.array(z.object({
    employer: z.string(), title: z.string(), location: z.string(),
    start: z.string().describe("As written in the resume."), end: z.string().describe("As written in the resume."),
    bullets: z.array(z.string()),
  })),
  education: z.array(z.object({ institution: z.string(), qualification: z.string(), dates: z.string() })),
  certifications: z.array(z.string()),
  projects: z.array(z.object({ name: z.string(), description: z.string() })),
});
export type ParsedResume = z.infer<typeof parsedResumeSchema>;

export function parseResume(ai: Ai, text: string): Promise<ParsedResume> {
  return ai.generate({
    schema: parsedResumeSchema,
    system: "You convert resumes to structured data. Copy the wording exactly. Use an empty string or list for anything missing. Never add or infer content.",
    data: { resume: text },
    task: "Convert this resume.",
    effort: "low",
  });
}

const candidateSchema = z.object({
  headline: z.string().describe("Current or most recent job title."),
  phone: z.string(), location: z.string().describe("City and country, as written."),
  linkedin: z.string(), github: z.string(), portfolio: z.string(),
  skills: z.array(z.string()),
  yearsExperience: z.number().nullable().describe("Total years of paid work, from the dates given. Null when there are no dates."),
});

/** Reads the user's details from their resume. Anything that the resume does not contain is left out. */
export async function readCandidate(ai: Ai, text: string) {
  const found = await ai.generate({
    schema: candidateSchema,
    system: "You extract a person's details from their resume. Copy the wording exactly. Use an empty string or list for anything missing. Never guess.",
    data: { resume: text },
    task: `Extract the details. Today is ${new Date().toISOString().slice(0, 10)}.`,
    effort: "low",
  });
  const source = text.toLowerCase();
  const digits = found.phone.replace(/\D/g, "");
  const link = (value: string) => {
    const bare = value.trim().replace(/^https?:\/\//i, "").replace(/\/$/, "");
    const url = `https://${bare}`;
    return bare && source.includes(bare.toLowerCase()) && z.url().safeParse(url).success ? url : undefined;
  };
  const place = found.location.trim();
  return {
    headline: found.headline.trim().slice(0, 300),
    phone: digits.length >= 7 && text.replace(/\D/g, "").includes(digits) ? found.phone.trim().slice(0, 40) : "",
    location: place.split(",").every((part) => source.includes(part.trim().toLowerCase())) ? place.slice(0, 200) : "",
    links: { linkedin: link(found.linkedin), github: link(found.github), portfolio: link(found.portfolio) },
    skills: [...new Set(found.skills.map((s) => s.trim().slice(0, 100)))].filter((s) => s && hasWord(source, s.toLowerCase())).slice(0, 100),
    yearsExperience: found.yearsExperience !== null && found.yearsExperience >= 0 && found.yearsExperience <= 60 ? Math.round(found.yearsExperience * 10) / 10 : null,
  };
}

/** The model refers to jobs by index, so it cannot change an employer, a job title or a date. */
const tailoringSchema = z.object({
  summary: z.string(),
  skills: z.array(z.string()).describe("Most relevant first."),
  experience: z.array(z.object({ index: z.number().int(), bullets: z.array(z.string()) })),
});

export interface AtsReport {
  before: number | null;
  after: number | null;
  covered: string[];
  /** Asked for by the job and absent from the resume. Shown to the user and never added. */
  missing: string[];
  /** Generated content that was removed because the original resume does not support it. */
  warnings: string[];
}

export async function tailorResume(ai: Ai, input: {
  resume: ParsedResume; resumeText: string; profileSkills: string[];
  job: { title: string; company: string; description: string }; analysis: JobAnalysis;
}): Promise<{ content: ParsedResume; report: AtsReport }> {
  const { resume, resumeText, profileSkills, job, analysis } = input;
  const draft = await ai.generate({
    schema: tailoringSchema,
    system:
      "You tailor resumes to a job. Reorder and reword what is there so that relevant experience is easy to find, using the job's " +
      "terms where they truthfully describe the same thing. Never add a skill, tool, number, result or duty that is not in the resume. " +
      "Start bullets with a strong verb and keep each under 30 words. Return every experience entry, identified by its index.",
    data: {
      resume: JSON.stringify({ ...resume, experience: resume.experience.map((item, index) => ({ index, ...item })) }),
      job: `${job.title}\n${job.company}\n\n${job.description}`,
      requirements: JSON.stringify(analysis.skills),
    },
    task: "Tailor the summary, skills and experience bullets to this job.",
    effort: "high",
  });

  const source = `${resumeText}\n${profileSkills.join("\n")}`.toLowerCase();
  const warnings: string[] = [];
  const supported = (text: string, label: string) => {
    const invented = unsupportedNumbers(text, source);
    if (invented.length) warnings.push(`Removed ${label} containing ${invented.join(", ")}, which is not in your resume: "${text}"`);
    return invented.length === 0;
  };

  const skills = [...new Set(draft.skills.map((skill) => skill.trim()).filter(Boolean))].filter((skill) => {
    const known = hasWord(source, skill.toLowerCase());
    if (!known) warnings.push(`Removed skill "${skill}", which is not in your resume or profile.`);
    return known;
  });
  const content: ParsedResume = {
    ...resume,
    summary: draft.summary && supported(draft.summary, "a summary") ? draft.summary : resume.summary,
    skills: skills.length ? skills : resume.skills,
    experience: resume.experience.map((item, index) => {
      const bullets = draft.experience.find((entry) => entry.index === index)?.bullets.filter((b) => b.trim() && supported(b, "a bullet")) ?? [];
      return bullets.length ? { ...item, bullets } : item;
    }),
  };

  const before = coverage(resumeText, analysis);
  const after = coverage(resumeToText(content), analysis);
  return { content, report: { before: before.percent, after: after.percent, covered: after.covered, missing: after.missing, warnings } };
}

/** Numbers in `text` that do not appear in `source`. Invented metrics are the most damaging kind of error. */
export function unsupportedNumbers(text: string, source: string): string[] {
  const numbers = (value: string) => (value.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replaceAll(",", ""));
  const known = new Set(numbers(source));
  return [...new Set(numbers(text))].filter((n) => !known.has(n));
}

export function coverage(text: string, analysis: JobAnalysis) {
  const lower = text.toLowerCase();
  const has = (skill: JobAnalysis["skills"][number]) => [skill.name, ...skill.aliases].some((n) => n.trim() && hasWord(lower, n.trim().toLowerCase()));
  const covered = analysis.skills.filter(has).map((s) => s.name);
  const missing = analysis.skills.filter((s) => !has(s)).map((s) => s.name);
  const total = covered.length + missing.length;
  return { percent: total ? Math.round((covered.length / total) * 100) : null, covered, missing };
}

export function resumeToText(resume: ParsedResume): string {
  return [
    resume.summary, resume.skills.join(", "),
    ...resume.experience.flatMap((e) => [`${e.title}, ${e.employer}`, ...e.bullets]),
    ...resume.projects.map((p) => `${p.name}: ${p.description}`),
    ...resume.education.map((e) => `${e.qualification}, ${e.institution}`),
    ...resume.certifications,
  ].join("\n");
}

export interface Contact { fullName: string; email: string; phone: string; location: string; links: Record<string, string> }

/** Single column, real headings and no tables or images, because applicant tracking systems misread those. */
export function resumeDocx(contact: Contact, resume: ParsedResume): Promise<Buffer> {
  const heading = (text: string) => new Paragraph({ text, heading: HeadingLevel.HEADING_2, spacing: { before: 240, after: 80 } });
  const bullet = (text: string) => new Paragraph({ text, numbering: { reference: "bullets", level: 0 } });
  const section = (title: string, children: Paragraph[]) => (children.length ? [heading(title), ...children] : []);
  return render([
    ...header(contact),
    ...section("Summary", resume.summary ? [new Paragraph(resume.summary)] : []),
    ...section("Skills", resume.skills.length ? [new Paragraph(resume.skills.join(", "))] : []),
    ...section("Experience", resume.experience.flatMap((e) => [
      new Paragraph({ spacing: { before: 120 }, children: [new TextRun({ text: `${e.title}, ${e.employer}`, bold: true })] }),
      new Paragraph([[e.start, e.end].filter(Boolean).join(" - "), e.location].filter(Boolean).join(" | ")),
      ...e.bullets.map(bullet),
    ])),
    ...section("Projects", resume.projects.map((p) => new Paragraph({ children: [new TextRun({ text: `${p.name}: `, bold: true }), new TextRun(p.description)] }))),
    ...section("Education", resume.education.map((e) => new Paragraph([e.qualification, e.institution, e.dates].filter(Boolean).join(", ")))),
    ...section("Certifications", resume.certifications.map(bullet)),
  ]);
}

export function letterDocx(contact: Contact, paragraphs: string[]): Promise<Buffer> {
  return render([...header(contact), ...paragraphs.map((text) => new Paragraph({ text, spacing: { before: 200 } })), new Paragraph({ text: contact.fullName, spacing: { before: 200 } })]);
}

const header = (contact: Contact) => [
  new Paragraph({ text: contact.fullName, heading: HeadingLevel.HEADING_1, alignment: AlignmentType.CENTER }),
  new Paragraph({
    text: [contact.email, contact.phone, contact.location, ...Object.values(contact.links)].filter(Boolean).join(" | "),
    alignment: AlignmentType.CENTER,
  }),
];

const render = (children: Paragraph[]) => Packer.toBuffer(new Document({
  styles: { default: { document: { run: { font: "Calibri", size: 22 } } } },
  numbering: { config: [{ reference: "bullets", levels: [{ level: 0, format: LevelFormat.BULLET, text: "\u2022", style: { paragraph: { indent: { left: 360, hanging: 260 } } } }] }] },
  sections: [{ properties: { page: { margin: { top: 1000, bottom: 1000, left: 1100, right: 1100 } } }, children }],
}));
