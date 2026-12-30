import { formUrl, sameSite } from "@job-agent/core/applications";
import { applicationEmail, outreachHash } from "@job-agent/core/outreach";
import { isSameJob } from "@job-agent/core/duplicates";
import { formPlanSchema, formSchema, openQuestions, planForm, replan, type FormPlan } from "@job-agent/core/form";
import { STARTER_BOARDS } from "@job-agent/core/role";
import { startRun } from "@job-agent/core/runs";
import { ADZUNA_COUNTRIES } from "@job-agent/core/sources";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { Deps } from "../app.ts";
import { HttpError } from "../errors.ts";
import { fileDigest } from "../documents.ts";
import { DAILY_APPLICATIONS, DAILY_EMAILS, dayAgo, reserveApplications, usedToday } from "../limits.ts";
import { applicationParts, batchFacts, describePlan, formFacts } from "../plans.ts";
import { requireUser } from "../sessions.ts";

const params = z.object({ id: z.uuid() });
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const MAX_BATCH = 40;
const APPROVAL_TTL = 2 * 60 * 60 * 1000;
const list = (value: string) => value.split(",").map((v) => v.trim().slice(0, 100)).filter(Boolean);

/**
 * Quick apply: one role, one review screen and one approval for the selected jobs. The approval covers only the
 * documents and details on that screen. The extension may submit a form when those alone complete it.
 */
export const huntRoutes = (deps: Deps): FastifyPluginAsync => async (app) => {
  const { db, queue } = deps;
  const shared = { onRequest: requireUser(deps, { extension: true }) };
  const webOnly = { onRequest: requireUser(deps) };

  const findItem = async (userId: string, applicationId: string) => {
    const item = await db.applyItem.findFirst({ where: { applicationId, userId }, include: { application: { include: applicationParts } } });
    if (!item) throw new HttpError(404, "Application not found.");
    return item;
  };
  const identity = { select: { title: true, company: true, location: true } } as const;
  /** Applications that were already sent, to find the same job advertised twice. */
  const sent = (userId: string) => db.application.findMany({
    where: { userId, OR: [{ status: { not: "SAVED" } }, { applyItem: { status: { in: ["QUEUED", "WORKING", "SUBMITTED"] } } }] }, select: { id: true, job: identity },
  });
  /** An approval that is still valid for exactly what would be sent now. */
  const findApproved = async (userId: string, rawParams: unknown) => {
    const item = await findItem(userId, params.parse(rawParams).id);
    if (!["QUEUED", "WORKING"].includes(item.status) || !item.expiresAt || item.expiresAt < new Date()) throw new HttpError(403, "Approve this application in the dashboard first.");
    const current = await batchFacts(deps, item.application);
    if (current.fingerprint !== item.fingerprint || !current.url) throw new HttpError(409, "Your details or documents changed since you approved this. Review it again.");
    return { ...current, url: current.url, item };
  };
  /** Has the open questions of a form answered in the background. Returns true while that is still going on. */
  const writeAnswers = async (userId: string, { applicationId, status, application }: Awaited<ReturnType<typeof findItem>>, plan: FormPlan) => {
    const questions = [...new Set(openQuestions(plan).map((f) => f.label))];
    if (!questions.length) return false;
    const input = { applicationId, task: "ANSWERS" };
    // Once per approval, unless the form shows a question that was not there before.
    if (status === "QUEUED" || questions.some((question) => !application.answers.some((a) => a.question === question))) {
      await db.applicationAnswer.createMany({ data: questions.map((question) => ({ applicationId, question, answer: "", needsUser: true, automatic: true })), skipDuplicates: true });
      // Without the background queue the form is still filled in, and the user answers.
      return startRun(db, queue, userId, "APPLICATION", input).then(() => true, () => false);
    }
    return !!(await db.agentRun.count({ where: { userId, agent: "APPLICATION", status: { in: ["QUEUED", "RUNNING"] }, input: { equals: input } } }));
  };

  app.get("/", webOnly, async ({ userId }) => {
    const [hunt, run, resume, extensions, user, items] = await Promise.all([
      db.hunt.findUnique({ where: { userId } }),
      db.agentRun.findFirst({ where: { userId, agent: "FINDER", input: { path: ["hunt"], equals: "GO" } }, orderBy: { createdAt: "desc" } }),
      db.resume.findFirst({ where: { userId, isPrimary: true }, select: { id: true, fileName: true } }),
      db.session.count({ where: { userId, kind: "EXTENSION", expiresAt: { gt: new Date() } } }),
      db.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, profile: true } }),
      db.applyItem.findMany({ where: { userId, application: { status: { in: ["SAVED", "APPLIED"] } } }, include: { application: { include: applicationParts } }, orderBy: { createdAt: "desc" }, take: 120 }),
    ]);
    const scores = new Map((await db.userJob.findMany({ where: { userId, jobId: { in: items.map((i) => i.application.jobId) } }, select: { jobId: true, score: true, breakdown: true } })).map((s) => [s.jobId, s]));
    const [earlier, used] = await Promise.all([sent(userId), usedToday(db, userId)]);
    const review = await Promise.all(items.map(async ({ application, status, detail, expiresAt }) => {
      const { job, documents } = application;
      const expired = ["QUEUED", "WORKING"].includes(status) && !!expiresAt && expiresAt < new Date();
      const current = await batchFacts(deps, application);
      const match = scores.get(job.id);
      return {
        applicationId: application.id, applied: application.status === "APPLIED",
        status: expired ? "READY" : status, detail: expired ? "The approval ran out before the extension got to it. Select it again." : detail,
        fingerprint: current.fingerprint, formUrl: current.url,
        job: { id: job.id, title: job.title, company: job.company, location: job.location, url: job.url, source: job.source, closed: !!job.closedAt },
        alreadyApplied: application.status === "SAVED" && earlier.some((other) => other.id !== application.id && isSameJob(other.job, job)),
        score: match?.score ?? null, breakdown: match?.breakdown ?? null,
        resume: documents.find((d) => d.type === "RESUME") ?? null, letter: documents.find((d) => d.type === "COVER_LETTER") ?? null,
        answers: current.facts.answers,
      };
    }));
    review.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    return { hunt, run, resume, extensionReady: extensions > 0, email: user.email, profile: user.profile, boards: STARTER_BOARDS.length, usedToday: used, dailyLimit: DAILY_APPLICATIONS, items: review };
  });

  /** Written applications for jobs that ask for one by email. Each is sent through its own route, with the hash of what was shown here. */
  app.get("/emails", webOnly, async ({ userId }) => {
    const [drafts, writing, user, sentToday] = await Promise.all([
      db.outreachEmail.findMany({
        where: { userId, status: { in: ["DRAFT", "FAILED"] }, application: { status: "SAVED", job: { closedAt: null, userJobs: { none: { userId, dismissedAt: { not: null } } } } } },
        include: { application: { include: applicationParts } }, orderBy: { createdAt: "desc" }, take: 60,
      }),
      db.agentRun.count({ where: { userId, agent: "APPLICATION", status: { in: ["QUEUED", "RUNNING"] }, input: { path: ["batch"], equals: "yes" } } }),
      db.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, profile: { select: { blockedEmails: true } } } }),
      db.outreachEmail.count({ where: { userId, status: { in: ["SENDING", "SENT"] }, updatedAt: { gte: dayAgo() } } }),
    ]);
    const invited = drafts.filter((d) => applicationEmail(d.application.job.description) === d.recipient && !user.profile?.blockedEmails.includes(d.recipient));
    const scores = new Map((await db.userJob.findMany({ where: { userId, jobId: { in: invited.map((d) => d.application.jobId) } }, select: { jobId: true, score: true } })).map((s) => [s.jobId, s.score]));
    const emails = await Promise.all(invited.map(async ({ application, ...email }) => {
      const file = formFacts(application).resumeFile;
      const { id, title, company, location, url } = application.job;
      return {
        id: email.id, applicationId: application.id, recipient: email.recipient, subject: email.subject, body: email.body, warnings: email.warnings, error: email.error, hasResume: !!file,
        hash: outreachHash(email, file ? await fileDigest(deps, userId, application.id, file) : null), job: { id, title, company, location, url }, score: scores.get(id) ?? null,
      };
    }));
    return { emails: emails.sort((a, b) => (b.score ?? 0) - (a.score ?? 0)), writing, from: deps.mailer?.from === user.email.toLowerCase() ? deps.mailer.from : null, sentToday, limit: DAILY_EMAILS };
  });

  /** The latest daily search, so that the extension can tell the user about it. */
  app.get("/morning", shared, async ({ userId }) => {
    const run = await db.agentRun.findFirst({
      where: { userId, agent: "FINDER", status: "SUCCEEDED", input: { path: ["hunt"], equals: "DAILY" }, createdAt: { gt: new Date(Date.now() - 18 * 60 * 60 * 1000) } }, orderBy: { createdAt: "desc" },
    });
    const { data } = z.object({ prepared: z.number(), emails: z.number().default(0) }).safeParse(run?.output);
    return { runId: run?.id ?? null, prepared: (data?.prepared ?? 0) + (data?.emails ?? 0) };
  });

  app.post("/", { ...webOnly, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
    const { userId } = request;
    const data = z.strictObject({
      role: z.string().trim().min(2).max(100), location: z.string().trim().max(200).default(""), country: z.enum(ADZUNA_COUNTRIES).default("in"),
      count: z.number().int().min(1).max(MAX_BATCH).default(5), daily: z.boolean().default(false), tailor: z.boolean().default(false),
    }).parse(request.body);
    if (!(await db.resume.count({ where: { userId, isPrimary: true } }))) throw new HttpError(409, "Upload your resume first.");
    await db.hunt.upsert({ where: { userId }, create: { ...data, userId }, update: data });
    // Match scores compare jobs with these.
    const profile = await db.profile.findUniqueOrThrow({ where: { userId } });
    await db.profile.update({
      where: { userId },
      data: { desiredTitles: [...new Set([...list(data.role), ...profile.desiredTitles])].slice(0, 100), ...(profile.desiredLocations.length ? {} : { desiredLocations: list(data.location).filter((p) => p.toLowerCase() !== "remote") }) },
    });
    return reply.code(202).send(await startRun(db, queue, userId, "FINDER", { hunt: "GO" }));
  });

  app.delete("/items/:id", webOnly, async (request, reply) => {
    const { application, status } = await findItem(request.userId, params.parse(request.params).id);
    if (status === "WORKING" || status === "SUBMITTED") throw new HttpError(409, "This application is already being sent.");
    await db.$transaction(async (tx) => {
      await tx.userJob.updateMany({ where: { userId: request.userId, jobId: application.jobId }, data: { dismissedAt: new Date() } });
      await tx.applyItem.deleteMany({ where: { applicationId: application.id } });
      // An application that was already sent stays in the history.
      await tx.application.deleteMany({ where: { id: application.id, status: "SAVED" } });
    });
    return reply.code(204).send();
  });

  /** The user approves the applications exactly as they were shown. Extension tokens cannot do this. */
  app.post("/approve", webOnly, async (request) => {
    const { userId } = request;
    const { items } = z.strictObject({ items: z.array(z.strictObject({ applicationId: z.uuid(), fingerprint: hash })).min(1).max(MAX_BATCH) }).parse(request.body);
    const expiresAt = new Date(Date.now() + APPROVAL_TTL);
    const earlier = await sent(userId);
    for (const { applicationId, fingerprint } of items) {
      const { application, status } = await findItem(userId, applicationId);
      const { title, company } = application.job;
      if (earlier.some((other) => other.id !== applicationId && isSameJob(other.job, application.job))) throw new HttpError(409, `You already applied to ${title} at ${company} through another advert.`);
      earlier.push(application);
      const current = await batchFacts(deps, application);
      if (!current.url) throw new HttpError(422, `Apply for ${title} at ${company} on the site itself.`);
      if (application.status !== "SAVED" || !["READY", "NEEDS_USER", "QUEUED", "WORKING"].includes(status)) throw new HttpError(409, `${title} at ${company} cannot be sent now.`);
      if (current.fingerprint !== fingerprint) throw new HttpError(409, `${title} at ${company} changed since you reviewed it. Review it again.`);
      if (!current.facts.fullName || !current.facts.phone) throw new HttpError(422, "Add your name and phone number first.");
    }
    await db.$transaction(async (tx) => {
      await reserveApplications(tx, userId, items.map((i) => i.applicationId));
      for (const { applicationId, fingerprint } of items) {
        await tx.applyItem.updateMany({ where: { applicationId, userId, status: { not: "SUBMITTED" } }, data: { status: "QUEUED", detail: "", fingerprint, expiresAt } });
        await tx.auditLog.create({ data: { userId, action: "batch.approved", detail: { applicationId, fingerprint } } });
      }
    });
    return { approved: items.length, expiresAt };
  });

  app.get("/queue", shared, async ({ userId }) => {
    const items = await db.applyItem.findMany({
      where: { userId, status: { in: ["QUEUED", "WORKING"] }, expiresAt: { gt: new Date() } }, include: { application: { include: { job: true } } }, orderBy: { createdAt: "asc" },
    });
    return items.map(({ application: { id, job } }) => ({ applicationId: id, title: job.title, company: job.company, formUrl: formUrl(job) }));
  });

  /** The extension sends the form it found and gets back what to fill in, and whether it may submit. It asks again while `writing` is true. */
  app.post("/queue/:id/form", shared, async (request) => {
    const { item, facts, url } = await findApproved(request.userId, request.params);
    const form = formSchema.parse(request.body);
    if (!sameSite(form, url)) throw new HttpError(409, "The page moved to a different site. Apply there yourself.");
    const plan = planForm(form, facts);
    await db.$transaction([
      db.application.update({ where: { id: item.applicationId }, data: { formPlan: plan } }),
      db.applyItem.update({ where: { applicationId: item.applicationId }, data: { status: "WORKING" } }),
    ]);
    const review = await describePlan(deps, request.userId, item.applicationId, plan);
    const writing = await writeAnswers(request.userId, item, plan);
    return { ...review, writing, unanswered: openQuestions(plan).filter((f) => f.type === "textarea").map((f) => f.label), maySubmit: !writing && !plan.captcha && !review.missing.length };
  });

  /** Uses up the approval. Must succeed before the extension presses submit. */
  app.post("/queue/:id/submit", shared, async (request) => {
    const { userId } = request;
    const { planHash } = z.strictObject({ planHash: hash }).parse(request.body);
    const { item, facts, url } = await findApproved(userId, request.params);
    const stored = formPlanSchema.safeParse(item.application.formPlan);
    if (!stored.success) throw new HttpError(409, "Read the form first.");
    // Built again from the approved facts, so a value that was edited in between can not slip through.
    const current = await describePlan(deps, userId, item.applicationId, replan(stored.data, facts));
    if (stored.data.captcha) throw new HttpError(409, "This site uses a CAPTCHA. Submit the form yourself.");
    if (current.planHash !== planHash || current.missing.length || !sameSite(stored.data, url)) throw new HttpError(409, "The form is not what you approved. Review it again.");
    const { count } = await db.applyItem.updateMany({
      where: { applicationId: item.applicationId, status: "WORKING", fingerprint: item.fingerprint, expiresAt: { gt: new Date() } },
      data: { status: "SUBMITTED", detail: "Submit was pressed. Waiting for the site to confirm." },
    });
    if (count !== 1) throw new HttpError(403, "This application was already submitted.");
    await db.auditLog.create({ data: { userId, action: "submission.started", detail: { applicationId: item.applicationId, planHash, url: stored.data.url } } });
    return { authorized: true };
  });

  /** The extension could not finish, so the user has to. */
  app.post("/queue/:id/needs-user", shared, async (request) => {
    const { detail } = z.strictObject({ detail: z.string().trim().min(1).max(1000) }).parse(request.body);
    const { applicationId } = await findItem(request.userId, params.parse(request.params).id);
    await db.applyItem.updateMany({ where: { applicationId, status: { in: ["QUEUED", "WORKING", "SUBMITTED"] }, application: { status: "SAVED" } }, data: { status: "NEEDS_USER", detail } });
    return { applicationId };
  });
};
