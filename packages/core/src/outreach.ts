import { createHash } from "node:crypto";
import { z } from "zod";
import type { Ai } from "./ai.ts";
import { unsupportedNumbers } from "./resume.ts";
import type { Candidate } from "./writing.ts";

export const contactSchema = z.object({ email: z.string(), kind: z.enum(["HIRING", "PERSON", "GENERAL"]), source: z.string() });
export type Contact = z.infer<typeof contactSchema>;

/** Mailboxes for other purposes. Writing to them about a job is a nuisance and does not help. */
const NOT_FOR_JOBS = /^(no-?reply|do-?not-?reply|privacy|dpo|gdpr|legal|abuse|security|postmaster|webmaster|billing|invoices?|accounts?|unsubscribe|press|media|pr|investors?|ir|compliance|grievances?|support|help|helpdesk|sales|marketing|partners?|example|name|email|user)([._+-]|$)/;
const HIRING = /^(hr|people|careers?|jobs?|talent|hiring|resumes?|cv|work|join|joinus)([._+-]|$)|career|recruit/;
const GENERAL = /^(info|hello|hi|hey|contact|contactus|team|office|admin|enquir(y|ies)|inquir(y|ies))([._+-]|$)/;
const EMAIL = /[a-z0-9][a-z0-9._%+-]*@(?:[a-z0-9-]+\.)+[a-z]{2,}/gi;
const FILE = /\.(png|jpe?g|gif|svg|webp|css|js)$/;

/** Addresses for candidates who need help with a disability or for reporting fraud. An application does not belong there. */
const OTHER_PURPOSE = /accommodat|disabilit|accessib|assistance|fraud|scam|impersonat|suspicious|privacy|data protection/i;
/** The words before an address, without other addresses: "privacy@..." says nothing about the one after it. */
const wordsBefore = (text: string, index: number) => text.slice(Math.max(0, index - 200), index).replace(EMAIL, " ");
const APPLY = /\b(apply|applying|applications?|send|resumes?|cvs?|e-?mail|reach|contact|write|interested)\b/i;
const QUESTIONS = /\bquestions?\b[^.!\n]*$/i;
/** The address that an advert asks applications to be sent to, or null. */
export function applicationEmail(description: string): string | null {
  for (const match of description.matchAll(EMAIL)) {
    const email = match[0].toLowerCase();
    const before = wordsBefore(description, match.index);
    const [local = ""] = email.split("@");
    if (FILE.test(email) || NOT_FOR_JOBS.test(local) || OTHER_PURPOSE.test(before)) continue;
    // Only the words right before the address say what it is for.
    const near = before.slice(-90);
    if (APPLY.test(near) && !QUESTIONS.test(near)) return email;
  }
  return null;
}

export const domainOf = (host: string) => host.toLowerCase().replace(/^www\./, "");
const related = (a: string, b: string) => a === b || a.endsWith(`.${b}`) || (b.endsWith(`.${a}`) && a.includes("."));

/**
 * Reads addresses that are written out on a page. Hidden or scrambled ones are left alone, because the
 * company did not want programs to read them. `domain` limits the result to the company's own addresses.
 */
export function findContacts(text: string, source: string, domain: string | null): Contact[] {
  const found = new Map<string, Contact>();
  for (const match of text.matchAll(EMAIL)) {
    const email = match[0].toLowerCase();
    if (OTHER_PURPOSE.test(wordsBefore(text, match.index))) continue;
    const [local = "", host = ""] = email.split("@");
    if (FILE.test(email) || NOT_FOR_JOBS.test(local) || (domain && !related(host, domain))) continue;
    found.set(email, { email, source, kind: HIRING.test(local) ? "HIRING" : GENERAL.test(local) ? "GENERAL" : "PERSON" });
  }
  return [...found.values()];
}

const ORDER = ["HIRING", "PERSON", "GENERAL"];
export function mergeContacts(lists: Contact[]): Contact[] {
  const unique = new Map<string, Contact>();
  for (const contact of lists) if (!unique.has(contact.email)) unique.set(contact.email, contact);
  return [...unique.values()].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)).slice(0, 20);
}

export async function writeOutreach(ai: Ai, candidate: Candidate, sender: { name: string; phone: string }, job: { title: string; company: string; description: string; url: string }, contact: Contact) {
  /** The advert asks for applications at this address, so this email is the application. */
  const invited = applicationEmail(job.description) === contact.email;
  const draft = await ai.generate({
    schema: z.object({ subject: z.string(), paragraphs: z.array(z.string()).describe("Greeting first, then the body. No sign-off and no signature.") }),
    system:
      "You write short emails from a job seeker to a company about one open job. At most 80 words, in short plain sentences. Say which job it is, give the two facts about " +
      "the candidate that fit it best, and end with one polite sentence. If the advert asks applicants to include or answer something, do so when the facts allow it. State only facts given about the candidate. Do not claim to know the " +
      "reader, to have been referred, or to have already applied. Do not list what the candidate lacks. Mention that the resume is attached. Write plainly. Do not use a person's name " +
      "in the greeting; open with \"Hello,\".",
    data: { candidate: candidate.facts, job: `${job.title}\n${job.company}\n\n${job.description}`, recipient: invited ? "The address the advert gives for applications. This email is the application" : contact.kind === "PERSON" ? "A person at the company" : "A shared company mailbox" },
    task: "Write the email.",
    effort: "medium",
  });
  const text = draft.paragraphs.map((p) => p.trim()).filter(Boolean).join("\n\n");
  const body = `${text}\n\nJob advert: ${job.url}\n\nRegards,\n${[sender.name, sender.phone].filter(Boolean).join("\n")}${invited ? "" : "\n\nIf you would rather not get emails from me, reply to say so and I will not write again."}`;
  return {
    subject: draft.subject.replace(/\s+/g, " ").trim().slice(0, 200), body,
    warnings: unsupportedNumbers(text, `${candidate.facts}\n${job.description}\n${job.title}`).map((n) => `Check "${n}": it is not in your resume, your profile or the job advert.`),
  };
}

/** Identifies the exact email the user approves, including the attached file. */
export const outreachHash = (email: { recipient: string; subject: string; body: string }, attachment: string | null) =>
  createHash("sha256").update(JSON.stringify([email.recipient, email.subject, email.body, attachment])).digest("hex");
