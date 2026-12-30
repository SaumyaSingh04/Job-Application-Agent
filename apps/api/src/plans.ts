import { fingerprint, formUrl } from "@job-agent/core/applications";
import { hashPlan, missingFields, type FormFacts, type FormPlan } from "@job-agent/core/form";
import type { Prisma } from "@job-agent/db";
import { z } from "zod";
import type { Deps } from "./app.ts";
import { fileDigest, letterSchema } from "./documents.ts";

export async function describePlan(deps: Deps, userId: string, applicationId: string, plan: FormPlan) {
  const digests: Record<string, string> = {};
  for (const field of plan.fields) {
    if (field.type === "file" && field.value) digests[field.value] = await fileDigest(deps, userId, applicationId, field.value);
  }
  const planHash = hashPlan(applicationId, plan, digests);
  const approval = await deps.db.submissionApproval.findFirst({ where: { applicationId, planHash, consumedAt: null, expiresAt: { gt: new Date() } } });
  return { applicationId, plan, planHash, missing: missingFields(plan), approvedUntil: approval?.expiresAt ?? null };
}

export const applicationParts = {
  job: true,
  answers: { orderBy: { createdAt: "asc" } },
  documents: { orderBy: { version: "desc" } },
  user: { include: { profile: true, resumes: { where: { isPrimary: true }, select: { id: true, fileName: true } } } },
} satisfies Prisma.ApplicationInclude;
export type FullApplication = Prisma.ApplicationGetPayload<{ include: typeof applicationParts }>;

/** Everything the application can put on a form without asking the user. */
export function formFacts({ user, answers, documents }: FullApplication): FormFacts {
  const { profile, resumes } = user;
  const tailored = documents.find((d) => d.type === "RESUME");
  const letter = documents.find((d) => d.type === "COVER_LETTER");
  return {
    fullName: profile?.fullName ?? "", email: user.email, phone: profile?.phone ?? "", location: profile?.location ?? "",
    links: z.record(z.string(), z.string()).parse(profile?.links ?? {}),
    answers: answers.filter((a) => a.answer).map(({ question, answer }) => ({ question, answer })),
    standard: {
      noticePeriodDays: profile?.noticePeriodDays ?? null, yearsExperience: profile?.yearsExperience ?? null,
      expectedSalary: profile?.expectedSalary ?? "", currentSalary: profile?.currentSalary ?? "",
      relocate: profile?.relocate ?? "", heardFrom: profile?.heardFrom ?? "", workCountries: profile?.workCountries ?? [],
      gender: profile?.gender ?? "", citizenship: profile?.citizenship ?? "",
    },
    resumeFile: tailored ? `document:${tailored.id}` : resumes[0] ? `resume:${resumes[0].id}` : null,
    letterFile: letter ? `document:${letter.id}` : null,
    letterText: letterSchema.safeParse(letter?.content).data?.paragraphs.join("\n\n") ?? "",
  };
}

/**
 * What a batch approval covers. It changes when any detail, document or destination changes. Answers that are written
 * for the form while applying are left out: the user approves those in advance, and the plan's hash protects them.
 */
export async function batchFacts(deps: Deps, application: FullApplication) {
  const facts = formFacts(application);
  const url = formUrl(application.job);
  const digest = (file: string | null) => (file ? fileDigest(deps, application.userId, application.id, file) : null);
  const digests = await Promise.all([digest(facts.resumeFile), digest(facts.letterFile)]);
  const shown = formFacts({ ...application, answers: application.answers.filter((a) => !a.automatic) });
  return { facts, url, fingerprint: fingerprint(url, shown, digests) };
}
