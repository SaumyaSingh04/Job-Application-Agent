import { followUpDate } from "@job-agent/core/applications";
import { applicationEmail, contactSchema, outreachHash } from "@job-agent/core/outreach";
import { startRun } from "@job-agent/core/runs";
import type { OutreachEmail } from "@job-agent/db";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { Deps } from "../app.ts";
import { fileDigest, loadFile } from "../documents.ts";
import { HttpError } from "../errors.ts";
import { DAILY_EMAILS, dayAgo } from "../limits.ts";
import { applicationParts, formFacts } from "../plans.ts";
import { requireUser } from "../sessions.ts";

const params = z.object({ id: z.uuid() });
const nested = z.object({ id: z.uuid(), childId: z.uuid() });
const address = z.strictObject({ recipient: z.email().max(320).transform((e) => e.toLowerCase()) });
const MONTH = 30 * 24 * 60 * 60 * 1000;
const EDITABLE = ["DRAFT", "FAILED"] as const;

/** Emails to addresses a company published. Each one is sent only after the user approves its exact text. */
export const outreachRoutes = (deps: Deps): FastifyPluginAsync => async (app) => {
  const { db, queue, mailer } = deps;
  app.addHook("onRequest", requireUser(deps));
  const limited = { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } };

  const find = async (userId: string, rawParams: unknown) => {
    const application = await db.application.findFirst({ where: { id: params.parse(rawParams).id, userId }, include: applicationParts });
    if (!application) throw new HttpError(404, "Application not found.");
    const contacts = z.array(contactSchema).catch([]).parse(application.contacts);
    const attachment = formFacts(application).resumeFile;
    return { application, contacts, attachment, digest: attachment ? await fileDigest(deps, userId, application.id, attachment) : null, blocked: application.user.profile?.blockedEmails ?? [] };
  };
  const findEmail = async (applicationId: string, rawParams: unknown) => {
    const email = await db.outreachEmail.findFirst({ where: { id: nested.parse(rawParams).childId, applicationId } });
    if (!email) throw new HttpError(404, "Email not found.");
    return email;
  };
  const sentSince = (userId: string, since: Date) => ({ userId, status: { in: ["SENDING" as const, "SENT" as const] }, updatedAt: { gte: since } });
  /** Claims the email, so that it can be sent only once and only within the limits. */
  const claim = (userId: string, email: OutreachEmail) => db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
    if ((await tx.outreachEmail.count({ where: sentSince(userId, dayAgo()) })) >= DAILY_EMAILS) throw new HttpError(409, `You can send ${DAILY_EMAILS} emails in 24 hours. Try again later.`);
    if (await tx.outreachEmail.count({ where: { ...sentSince(userId, new Date(Date.now() - MONTH)), recipient: email.recipient, id: { not: email.id } } })) throw new HttpError(409, "You already wrote to this address in the last 30 days.");
    const { count } = await tx.outreachEmail.updateMany({ where: { id: email.id, updatedAt: email.updatedAt, status: { in: [...EDITABLE] } }, data: { status: "SENDING", error: "" } });
    if (count !== 1) throw new HttpError(409, "This email was already sent or changed.");
  });

  app.get("/:id/outreach", async (request) => {
    const { application, contacts, attachment, digest, blocked } = await find(request.userId, request.params);
    const [emails, sentToday] = await Promise.all([
      db.outreachEmail.findMany({ where: { applicationId: application.id }, orderBy: { createdAt: "asc" } }),
      db.outreachEmail.count({ where: sentSince(request.userId, dayAgo()) }),
    ]);
    return {
      searched: application.contacts !== null, contacts: contacts.filter((c) => !blocked.includes(c.email)), hasResume: !!attachment,
      emails: emails.map(({ userId: _user, ...email }) => ({ ...email, hash: outreachHash(email, digest) })),
      from: mailer?.from === application.user.email.toLowerCase() ? mailer.from : null, sentToday, limit: DAILY_EMAILS,
    };
  });

  app.post("/:id/contacts", limited, async (request, reply) => {
    const { application } = await find(request.userId, request.params);
    const { website } = z.strictObject({ website: z.url({ protocol: /^https$/, error: "Enter the full address, such as https://company.com." }).max(500) }).parse(request.body);
    return reply.code(202).send(await startRun(db, queue, request.userId, "APPLICATION", { applicationId: application.id, task: "CONTACTS", website }));
  });

  app.post("/:id/emails", limited, async (request, reply) => {
    const { application, contacts, blocked } = await find(request.userId, request.params);
    const { recipient } = address.parse(request.body);
    if (!contacts.some((c) => c.email === recipient)) throw new HttpError(422, "Only addresses that the company published can be used.");
    if (blocked.includes(recipient)) throw new HttpError(409, "You chose not to write to this address again.");
    if (await db.outreachEmail.count({ where: { applicationId: application.id, recipient, status: { in: ["SENDING", "SENT"] } } })) throw new HttpError(409, "You already wrote to this address about this job.");
    return reply.code(202).send(await startRun(db, queue, request.userId, "APPLICATION", { applicationId: application.id, task: "EMAIL", recipient }));
  });

  app.patch("/:id/emails/:childId", async (request) => {
    const { application, digest } = await find(request.userId, request.params);
    const { id } = await findEmail(application.id, request.params);
    const data = z.strictObject({ subject: z.string().trim().min(1).max(200).regex(/^[^\r\n]*$/), body: z.string().trim().min(1).max(10_000) }).parse(request.body);
    const { count } = await db.outreachEmail.updateMany({ where: { id, status: { in: [...EDITABLE] } }, data: { ...data, status: "DRAFT", error: "", warnings: [] } });
    if (!count) throw new HttpError(409, "This email was already sent.");
    return { id, hash: outreachHash({ ...(await findEmail(application.id, request.params)) }, digest) };
  });

  /** The user approves and sends exactly what they were shown. A failed email is never sent again by itself. */
  app.post("/:id/emails/:childId/send", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request) => {
    const { userId } = request;
    const { application, attachment, digest, blocked } = await find(userId, request.params);
    const email = await findEmail(application.id, request.params);
    const { hash } = z.strictObject({ hash: z.string() }).parse(request.body);
    if (!mailer || mailer.from !== application.user.email.toLowerCase()) throw new HttpError(409, "No mailbox is set up for your account. Open the draft in your own email program.");
    if (blocked.includes(email.recipient)) throw new HttpError(409, "You chose not to write to this address again.");
    if (hash !== outreachHash(email, digest)) throw new HttpError(409, "The email or your resume changed since you reviewed it. Review it again.");
    const file = attachment ? await loadFile(deps, userId, application.id, attachment) : null;
    await claim(userId, email);
    await db.auditLog.create({ data: { userId, action: "email.approved", detail: { applicationId: application.id, recipient: email.recipient, hash } } });
    try {
      await mailer.send({ to: email.recipient, subject: email.subject, text: email.body, fromName: application.user.profile?.fullName ?? "", attachment: file && { filename: file.fileName, content: file.data, contentType: file.mimeType } });
    } catch (error) {
      request.log.error(error);
      await db.outreachEmail.update({ where: { id: email.id }, data: { status: "FAILED", error: "The mail server did not accept it. Check your Sent folder before trying again." } });
      throw new HttpError(422, "The mail server did not accept the email. Check SMTP_URL, and your Sent folder before trying again.");
    }
    await db.outreachEmail.update({ where: { id: email.id }, data: { status: "SENT", sentAt: new Date() } });
    // The advert asked for applications at this address, so the job has now been applied to.
    if (applicationEmail(application.job.description) === email.recipient) {
      const { count } = await db.application.updateMany({ where: { id: application.id, status: "SAVED" }, data: { status: "APPLIED", appliedAt: new Date(), followUpAt: application.followUpAt ?? followUpDate() } });
      if (count) await db.applicationEvent.create({ data: { applicationId: application.id, fromStatus: "SAVED", toStatus: "APPLIED", note: `Applied by email to ${email.recipient}.` } });
    }
    return { id: email.id, status: "SENT" };
  });

  /** For users who sent the draft from their own email program. */
  app.post("/:id/emails/:childId/sent", async (request) => {
    const { application } = await find(request.userId, request.params);
    const email = await findEmail(application.id, request.params);
    const { count } = await db.outreachEmail.updateMany({ where: { id: email.id, status: { not: "SENT" } }, data: { status: "SENT", sentAt: new Date(), error: "" } });
    if (!count) throw new HttpError(409, "This email is already marked as sent.");
    return { id: email.id, status: "SENT" };
  });

  /** Someone asked not to be written to. */
  app.post("/:id/block", async (request, reply) => {
    const { blocked } = await find(request.userId, request.params);
    const { recipient } = address.parse(request.body);
    await db.$transaction([
      db.profile.update({ where: { userId: request.userId }, data: { blockedEmails: [...new Set([...blocked, recipient])] } }),
      db.outreachEmail.deleteMany({ where: { userId: request.userId, recipient, status: { in: [...EDITABLE] } } }),
    ]);
    return reply.code(204).send();
  });
};
