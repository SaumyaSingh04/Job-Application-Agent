import { parseJobLink } from "@job-agent/core/alert-email";
import { followUpDate, openApplication } from "@job-agent/core/applications";
import { editPlan, formPlanSchema, formSchema, planForm, type FormPlan } from "@job-agent/core/form";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { Deps } from "../app.ts";
import { loadFile } from "../documents.ts";
import { HttpError } from "../errors.ts";
import { reserveApplications } from "../limits.ts";
import { applicationParts, describePlan, formFacts } from "../plans.ts";
import { savePrivateJob } from "../private-jobs.ts";
import { rescore } from "../rescore.ts";
import { requireUser } from "../sessions.ts";

const params = z.object({ id: z.uuid() });
const hashBody = z.strictObject({ planHash: z.string().regex(/^[0-9a-f]{64}$/) });
const APPROVAL_TTL = 30 * 60 * 1000;

/** Form plans, approval and submission. The extension can use everything here except approval. */
export const formRoutes = (deps: Deps): FastifyPluginAsync => async (app) => {
  const { db } = deps;
  const shared = { onRequest: requireUser(deps, { extension: true }) };
  const webOnly = { onRequest: requireUser(deps) };

  const find = async (userId: string, rawParams: unknown) => {
    const { id } = params.parse(rawParams);
    const application = await db.application.findFirst({ where: { id, userId } });
    if (!application) throw new HttpError(404, "Application not found.");
    return application;
  };
  const loadPlan = async (userId: string, rawParams: unknown) => {
    const application = await find(userId, rawParams);
    if (!application.formPlan) throw new HttpError(404, "No form has been detected for this application yet.");
    return { application, plan: formPlanSchema.parse(application.formPlan) };
  };
  const describe = (userId: string, applicationId: string, plan: FormPlan) => describePlan(deps, userId, applicationId, plan);

  /** Called by the extension on an application page: finds or creates the matching application. */
  app.post("/from-page", shared, async (request) => {
    const page = z.strictObject({
      url: z.url({ protocol: /^https?$/ }).max(2000), title: z.string().trim().min(1).max(300), company: z.string().trim().max(200),
    }).parse(request.body);
    if (parseJobLink(page.url)) throw new HttpError(403, "This site does not allow application assistants. Apply there yourself, then update the status here.");
    const { userId } = request;
    const known = await db.userJob.findFirst({ where: { userId, job: { OR: [{ url: page.url }, { applyUrl: page.url }] } }, orderBy: { createdAt: "asc" } });
    let jobId = known?.jobId;
    if (!jobId) {
      const details = { title: page.title, company: page.company, location: "", description: "" };
      jobId = (await savePrivateJob(db, userId, "MANUAL", page.url, details)).job.id;
      await rescore(deps, request.log, userId);
    }
    return (await openApplication(db, userId, jobId)).application;
  });

  app.put("/:id/form", shared, async (request) => {
    const { userId } = request;
    const { id } = await find(userId, request.params);
    const form = formSchema.parse(request.body);
    const plan = planForm(form, formFacts(await db.application.findUniqueOrThrow({ where: { id }, include: applicationParts })));
    await db.application.update({ where: { id }, data: { formPlan: plan } });
    return describe(userId, id, plan);
  });

  app.get("/:id/form", shared, async (request) => {
    const { application, plan } = await loadPlan(request.userId, request.params);
    return describe(request.userId, application.id, plan);
  });

  app.patch("/:id/form", webOnly, async (request) => {
    const { application, plan } = await loadPlan(request.userId, request.params);
    const { values } = z.strictObject({ values: z.record(z.string(), z.string().max(10_000)) }).parse(request.body);
    const edited = editPlan(plan, values);
    if (!edited) throw new HttpError(400, "A value does not fit its field.");
    const described = await describe(request.userId, application.id, edited); // Also checks file ownership.
    await db.application.update({ where: { id: application.id }, data: { formPlan: edited } });
    return described;
  });

  app.get("/:id/form/files/:fieldId", shared, async (request, reply) => {
    const { application, plan } = await loadPlan(request.userId, request.params);
    const { fieldId } = z.object({ fieldId: z.string() }).parse(request.params);
    const field = plan.fields.find((f) => f.id === fieldId && f.type === "file" && f.value);
    if (!field) throw new HttpError(404, "No file is attached to this field.");
    const file = await loadFile(deps, request.userId, application.id, field.value);
    return reply.type(file.mimeType).header("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(file.fileName)}`).send(file.data);
  });

  /** The user approves the exact plan they were shown. Extension tokens cannot do this. */
  app.post("/:id/approve", webOnly, async (request) => {
    const { planHash } = hashBody.parse(request.body);
    const { application, plan } = await loadPlan(request.userId, request.params);
    const current = await describe(request.userId, application.id, plan);
    if (current.planHash !== planHash) throw new HttpError(409, "The form changed since you reviewed it. Review it again.");
    if (current.missing.length) throw new HttpError(422, `Complete these fields first: ${current.missing.join(", ")}`);
    const expiresAt = new Date(Date.now() + APPROVAL_TTL);
    await db.$transaction(async (tx) => {
      await reserveApplications(tx, request.userId, [application.id]);
      await tx.submissionApproval.deleteMany({ where: { applicationId: application.id, consumedAt: null } });
      await tx.submissionApproval.create({ data: { applicationId: application.id, planHash, expiresAt } });
      await tx.auditLog.create({ data: { userId: request.userId, action: "submission.approved", detail: { applicationId: application.id, planHash, url: plan.url } } });
    });
    return { ...current, approvedUntil: expiresAt };
  });

  /** Uses up the approval. Must succeed before the extension presses submit. */
  app.post("/:id/submit", shared, async (request) => {
    const { planHash } = hashBody.parse(request.body);
    const { application, plan } = await loadPlan(request.userId, request.params);
    const current = await describe(request.userId, application.id, plan);
    if (plan.captcha) throw new HttpError(409, "This site uses a CAPTCHA. Submit the form yourself.");
    if (current.planHash !== planHash) throw new HttpError(409, "The form changed since you approved it. Review it again.");
    const { count } = await db.submissionApproval.updateMany({
      where: { applicationId: application.id, planHash, consumedAt: null, expiresAt: { gt: new Date() } }, data: { consumedAt: new Date() },
    });
    if (count !== 1) throw new HttpError(403, "Approve this submission in the dashboard first.");
    await db.auditLog.create({ data: { userId: request.userId, action: "submission.started", detail: { applicationId: application.id, planHash, url: plan.url } } });
    return { authorized: true };
  });

  /** Called when the site shows its confirmation page after the form was sent. */
  app.post("/:id/confirm", shared, async (request) => {
    const { id } = await find(request.userId, request.params);
    const { count } = await db.application.updateMany({ where: { id, status: "SAVED" }, data: { status: "APPLIED", appliedAt: new Date() } });
    if (count) await db.application.updateMany({ where: { id, followUpAt: null }, data: { followUpAt: followUpDate() } });
    if (count) await db.applicationEvent.create({ data: { applicationId: id, fromStatus: "SAVED", toStatus: "APPLIED", note: "The site confirmed the application." } });
    await db.applyItem.updateMany({ where: { applicationId: id }, data: { status: "SUBMITTED", detail: "The site confirmed the application." } });
    return { id, applied: true };
  });
};
