import { createHash } from "node:crypto";
import type { PrismaClient } from "@job-agent/db";
import { parseJobLink } from "./alert-email.ts";
import type { DetectedForm, FormFacts } from "./form.ts";

/** A week is a usual time to wait before asking about an application. */
export const followUpDate = () => new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

export async function openApplication(db: PrismaClient, userId: string, jobId: string) {
  const { count } = await db.application.createMany({ data: [{ userId, jobId }], skipDuplicates: true });
  const application = await db.application.findUniqueOrThrow({ where: { userId_jobId: { userId, jobId } }, omit: { formPlan: true } });
  if (count) await db.applicationEvent.create({ data: { applicationId: application.id, toStatus: "SAVED" } });
  return { application, created: count === 1 };
}

/** The page that holds a job's application form, or null when the user has to find it themselves. */
export function formUrl(job: { source: string; dedupeKey: string; url: string; applyUrl: string | null }): string | null {
  switch (job.source) {
    case "GREENHOUSE": {
      // Companies often embed the form in their own site. This is the same form on its own page.
      const [, board = "", token = ""] = job.dedupeKey.split(":");
      return `https://job-boards.greenhouse.io/embed/job_app?${new URLSearchParams({ for: board, token })}`;
    }
    case "LEVER": return job.applyUrl ?? `${job.url}/apply`;
    case "ASHBY": return job.applyUrl ?? `${job.url}/application`;
    // LinkedIn, Naukri and similar sites do not allow assistants.
    case "MANUAL": return parseJobLink(job.url) ? null : job.applyUrl ?? job.url;
    default: return null;
  }
}

export const sameSite = (form: Pick<DetectedForm, "url">, expected: string) => new URL(form.url).host === new URL(expected).host;

/** Identifies everything that may be sent to a site: where it goes, the user's details and the attached files. */
export function fingerprint(url: string | null, facts: FormFacts, fileDigests: (string | null)[]): string {
  const { answers, links, standard, ...rest } = facts;
  const pairs = (value: object) => Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1));
  const content = [url, pairs(rest), pairs(links), pairs(standard ?? {}), answers.map((a) => [a.question, a.answer]).sort(), fileDigests];
  return createHash("sha256").update(JSON.stringify(content)).digest("hex");
}
