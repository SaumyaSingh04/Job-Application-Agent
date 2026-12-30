import { AiError, type Ai } from "@job-agent/core/ai";
import { findDuplicates } from "@job-agent/core/duplicates";
import { prepareInterview } from "@job-agent/core/interview";
import { contactSchema, domainOf, findContacts, mergeContacts, writeOutreach } from "@job-agent/core/outreach";
import { analyzeJob, jobAnalysisSchema, type JobAnalysis } from "@job-agent/core/analysis";
import { scoreJob } from "@job-agent/core/match";
import { parsedResumeSchema, parseResume, resumeToText, tailorResume } from "@job-agent/core/resume";
import { formPlanSchema } from "@job-agent/core/form";
import { answerQuestions, writeCoverLetter } from "@job-agent/core/writing";
import type { DocumentType, Job, Prisma, PrismaClient, Resume } from "@job-agent/db";
import { UnrecoverableError } from "bullmq";
import { z } from "zod";
import { fetchPage, readCompanySite, WebsiteError, type FetchPage } from "./website.ts";

type Json = Prisma.InputJsonObject;

export async function runAnalyzer(db: PrismaClient, ai: Ai, userId: string, input: unknown): Promise<Json> {
  const { jobId } = z.object({ jobId: z.uuid() }).parse(input);
  const row = await db.userJob.findUnique({ where: { userId_jobId: { userId, jobId } }, include: { job: true } });
  if (!row) throw new UnrecoverableError("Job not found.");
  await ensureAnalysis(db, ai, row.job);
  return runMatcher(db, userId, { jobId });
}

async function ensureAnalysis(db: PrismaClient, ai: Ai, job: Job): Promise<JobAnalysis> {
  if (job.analyzedAt) {
    const stored = jobAnalysisSchema.safeParse(job.analysis);
    if (stored.success) return stored.data;
  }
  if (job.description.length < 100) throw new UnrecoverableError("Add the job description first. There is not enough text to analyze.");
  const analysis = await analyzeJob(ai, job);
  await db.job.update({ where: { id: job.id }, data: { analysis, analyzedAt: new Date() } });
  return analysis;
}

/** Scores one job, or every open job in the user's feed when no id is given. */
export async function runMatcher(db: PrismaClient, userId: string, input: unknown): Promise<Json> {
  const { jobId } = z.object({ jobId: z.uuid().optional() }).parse(input);
  const profile = await db.profile.findUnique({ where: { userId } });
  if (!profile) throw new UnrecoverableError("Profile not found.");
  const resume = await db.resume.findFirst({ where: { userId, isPrimary: true }, select: { text: true } });

  let scored = 0;
  let cursor: string | undefined;
  for (;;) {
    const rows = await db.userJob.findMany({
      where: { userId, ...(jobId ? { jobId } : { dismissedAt: null, job: { closedAt: null } }) },
      include: { job: true },
      orderBy: { jobId: "asc" },
      take: 100,
      ...(cursor ? { skip: 1, cursor: { userId_jobId: { userId, jobId: cursor } } } : {}),
    });
    for (const { job } of rows) {
      const analysis = job.analyzedAt ? jobAnalysisSchema.safeParse(job.analysis).data ?? null : null;
      const { score, breakdown } = scoreJob(profile, resume?.text ?? "", job, analysis);
      await db.userJob.updateMany({ where: { userId, jobId: job.id }, data: { score, breakdown: breakdown as unknown as Json, matchedAt: new Date() } });
      if (score !== null) scored++;
    }
    cursor = rows.at(-1)?.jobId;
    if (rows.length < 100) break;
  }
  if (!jobId) await markDuplicates(db, userId);
  return { scored };
}

/** Hides copies of a job that was also found on a better source. */
async function markDuplicates(db: PrismaClient, userId: string) {
  const rows = await db.userJob.findMany({
    where: { userId, job: { closedAt: null } },
    select: { duplicateOf: true, job: { select: { id: true, title: true, company: true, location: true, source: true } } },
  });
  const copies = findDuplicates(rows.map((row) => row.job));
  for (const { job, duplicateOf } of rows) {
    const original = copies.get(job.id) ?? null;
    if (original !== duplicateOf) await db.userJob.updateMany({ where: { userId, jobId: job.id }, data: { duplicateOf: original } });
  }
}

const resumeInput = z.union([z.object({ resumeId: z.uuid() }), z.object({ applicationId: z.uuid() })]);

export async function runResume(db: PrismaClient, ai: Ai, userId: string, input: unknown): Promise<Json> {
  const target = resumeInput.parse(input);
  if ("resumeId" in target) {
    const resume = await db.resume.findFirst({ where: { id: target.resumeId, userId } });
    if (!resume) throw new UnrecoverableError("Resume not found.");
    await ensureParsed(db, ai, resume);
    return { resumeId: resume.id };
  }

  const { application, document } = await tailor(db, ai, userId, target.applicationId);
  await notify(db, userId, `Tailored resume ready for ${application.job.title}`, application.id);
  return { documentId: document.id };
}

async function tailor(db: PrismaClient, ai: Ai, userId: string, applicationId: string) {
  const { application, profile, resume } = await loadApplication(db, userId, applicationId);
  if (!resume) throw new UnrecoverableError("Upload a resume first.");
  const [parsed, analysis] = [await ensureParsed(db, ai, resume), await ensureAnalysis(db, ai, application.job)];
  const { content, report } = await tailorResume(ai, { resume: parsed, resumeText: resume.text, profileSkills: profile.skills, job: application.job, analysis });
  const document = await saveDocument(db, application.id, "RESUME", content, report as unknown as Json, resume.id);
  return { application, document };
}

/** Writes what quick apply needs, skipping anything that an earlier attempt already wrote. */
async function runPrepare(db: PrismaClient, ai: Ai, userId: string, applicationId: string): Promise<Json> {
  const written = async (type: DocumentType) => (await db.document.count({ where: { applicationId, type } })) > 0;
  if (!(await written("RESUME"))) {
    const { application } = await tailor(db, ai, userId, applicationId);
    await runMatcher(db, userId, { jobId: application.jobId });
  }
  if (!(await written("COVER_LETTER"))) await writeLetter(db, ai, userId, applicationId);
  await db.applyItem.updateMany({ where: { applicationId, status: "PREPARING" }, data: { status: "READY", detail: "" } });
  return { applicationId };
}

export async function ensureParsed(db: PrismaClient, ai: Ai, resume: Resume) {
  const stored = parsedResumeSchema.safeParse(resume.parsed);
  if (stored.success) return stored.data;
  const parsed = await parseResume(ai, resume.text);
  await db.resume.update({ where: { id: resume.id }, data: { parsed } });
  return parsed;
}

const applicationInput = z.discriminatedUnion("task", [
  z.object({ applicationId: z.uuid(), task: z.enum(["LETTER", "ANSWERS", "PREPARE", "INTERVIEW"]) }),
  z.object({ applicationId: z.uuid(), task: z.literal("CONTACTS"), website: z.string() }),
  z.object({ applicationId: z.uuid(), task: z.literal("EMAIL"), recipient: z.string(), batch: z.string().optional() }),
]);

export async function runApplication(db: PrismaClient, ai: Ai, userId: string, input: unknown, loadPage: FetchPage = fetchPage): Promise<Json> {
  const parsed = applicationInput.parse(input);
  const { applicationId, task } = parsed;
  if (parsed.task === "CONTACTS") return runContacts(db, userId, applicationId, parsed.website, loadPage);
  if (parsed.task === "EMAIL") return runEmail(db, ai, userId, applicationId, parsed.recipient, !!parsed.batch);
  if (task === "INTERVIEW") {
    const { candidate, job } = await loadCandidate(db, userId, applicationId);
    if (job.description.length < 100) throw new UnrecoverableError("Add the job description first. There is not enough text to prepare from.");
    const document = await saveDocument(db, applicationId, "INTERVIEW_PREP", await prepareInterview(ai, candidate, job));
    await notify(db, userId, `Interview preparation ready for ${job.title}`, applicationId);
    return { documentId: document.id };
  }
  if (task === "PREPARE") return runPrepare(db, ai, userId, applicationId);
  if (task === "LETTER") {
    const { document, job } = await writeLetter(db, ai, userId, applicationId);
    await notify(db, userId, `Cover letter ready for ${job.title}`, applicationId);
    return { documentId: document.id };
  }

  const { candidate, job } = await loadCandidate(db, userId, applicationId);
  const open = await db.applicationAnswer.findMany({ where: { applicationId, answer: "" } });
  if (!open.length) return { answered: 0, needsUser: 0 };
  const { formPlan } = await db.application.findUniqueOrThrow({ where: { id: applicationId }, select: { formPlan: true } });
  const choices = (formPlanSchema.safeParse(formPlan).data?.fields ?? []).filter((f) => f.options?.length).map((f) => [f.label, f.options!.map((o) => o.label)]);
  const drafts = await answerQuestions(ai, candidate, job, open.map((row) => row.question), Object.fromEntries(choices));
  for (const { question, answer, needsUser } of drafts) {
    // Only fills blanks, so an answer typed by the user in the meantime is kept.
    await db.applicationAnswer.updateMany({ where: { applicationId, question, answer: "" }, data: { answer, needsUser } });
  }
  const needsUser = drafts.filter((draft) => draft.needsUser).length;
  if (open.some((row) => !row.automatic)) await notify(db, userId, `Draft answers ready for ${job.title}`, applicationId);
  return { answered: drafts.length - needsUser, needsUser };
}

async function runContacts(db: PrismaClient, userId: string, applicationId: string, website: string, loadPage: FetchPage): Promise<Json> {
  const { application: { job } } = await loadApplication(db, userId, applicationId);
  // An address in the advert was put there for applicants, whatever its domain is.
  const advertised = findContacts(job.description, job.url, null);
  let note = "";
  const published = await readCompanySite(website, loadPage).catch((error: unknown) => {
    if (!(error instanceof WebsiteError)) throw error;
    if (!advertised.length) throw new UnrecoverableError(error.message);
    note = `${error.message} Only the address in the advert is shown.`;
    return [];
  });
  const contacts = mergeContacts([...advertised, ...published]);
  await db.application.update({ where: { id: applicationId }, data: { contacts } });
  return { found: contacts.length, note, website: domainOf(new URL(website).hostname) };
}

async function runEmail(db: PrismaClient, ai: Ai, userId: string, applicationId: string, recipient: string, quiet = false): Promise<Json> {
  const { application, profile } = await loadApplication(db, userId, applicationId);
  const contact = z.array(contactSchema).catch([]).parse(application.contacts).find((c) => c.email === recipient);
  if (!contact) throw new UnrecoverableError("This address was not published by the company.");
  const { candidate, job } = await loadCandidate(db, userId, applicationId);
  const draft = await writeOutreach(ai, candidate, { name: profile.fullName, phone: profile.phone }, job, contact);
  await db.outreachEmail.createMany({ data: [{ userId, applicationId, recipient, ...draft }], skipDuplicates: true });
  await db.outreachEmail.updateMany({ where: { applicationId, recipient, status: { in: ["DRAFT", "FAILED"] } }, data: { ...draft, status: "DRAFT", error: "" } });
  if (!quiet) await notify(db, userId, `Email draft ready for ${job.company}`, applicationId);
  return { recipient };
}

async function loadCandidate(db: PrismaClient, userId: string, applicationId: string) {
  const { application, profile, resume } = await loadApplication(db, userId, applicationId);
  const tailored = await db.document.findFirst({ where: { applicationId, type: "RESUME" }, orderBy: { version: "desc" } });
  const tailoredResume = parsedResumeSchema.safeParse(tailored?.content);
  return { job: application.job, candidate: { facts: candidateFacts(profile, tailoredResume.success ? resumeToText(tailoredResume.data) : "", resume?.text ?? "") } };
}

async function writeLetter(db: PrismaClient, ai: Ai, userId: string, applicationId: string) {
  const { candidate, job } = await loadCandidate(db, userId, applicationId);
  if (job.description.length < 100) throw new UnrecoverableError("Add the job description first. There is not enough text to write a letter.");
  return { job, document: await saveDocument(db, applicationId, "COVER_LETTER", await writeCoverLetter(ai, candidate, job)) };
}

async function loadApplication(db: PrismaClient, userId: string, id: string) {
  const application = await db.application.findFirst({ where: { id, userId }, include: { job: true } });
  if (!application) throw new UnrecoverableError("Application not found.");
  const [profile, resume] = await Promise.all([
    db.profile.findUniqueOrThrow({ where: { userId } }),
    db.resume.findFirst({ where: { userId, isPrimary: true } }),
  ]);
  return { application, profile, resume };
}

function candidateFacts(profile: Awaited<ReturnType<typeof loadApplication>>["profile"], tailored: string, original: string) {
  const facts: [string, unknown][] = [
    ["Name", profile.fullName], ["Headline", profile.headline], ["Location", profile.location], ["Skills", profile.skills.join(", ")],
    ["Years of experience", profile.yearsExperience], ["Work authorization", profile.workAuthorization], ["Notice period in days", profile.noticePeriodDays],
    ["Minimum yearly salary", profile.minSalary && `${profile.minSalary} ${profile.salaryCurrency ?? ""}`],
    ["Current salary", profile.currentSalary], ["Expected salary", profile.expectedSalary], ["Willing to relocate", profile.relocate], ["LinkedIn, GitHub and portfolio", Object.values(z.record(z.string(), z.string()).catch({}).parse(profile.links)).join(", ")],
    ["In the candidate's own words", profile.extraFacts],
    ["Countries where they may work without sponsorship", profile.workCountries.join(", ")],
  ];
  const lines = facts.filter(([, value]) => value !== null && value !== "").map(([name, value]) => `${name}: ${value}`);
  return [lines.join("\n"), tailored && `Resume tailored to this job:\n${tailored}`, original && `Full resume:\n${original}`].filter(Boolean).join("\n\n");
}

async function saveDocument(db: PrismaClient, applicationId: string, type: DocumentType, content: Json, report?: Json, baseResumeId?: string) {
  return db.$transaction(async (tx) => {
    // Locks the application so that two runs cannot take the same version number.
    await tx.$queryRaw`SELECT id FROM "Application" WHERE id = ${applicationId}::uuid FOR UPDATE`;
    const latest = await tx.document.aggregate({ where: { applicationId, type }, _max: { version: true } });
    return tx.document.create({ data: { applicationId, type, content, report, baseResumeId, version: (latest._max.version ?? 0) + 1 } });
  });
}

const notify = (db: PrismaClient, userId: string, title: string, applicationId: string) =>
  db.notification.create({ data: { userId, type: "document.ready", title, link: `/applications/${applicationId}` } });

export const isPermanent = (error: unknown) => error instanceof AiError && error.permanent;
