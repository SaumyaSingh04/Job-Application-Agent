import { z } from "zod";
import type { Ai } from "./ai.ts";

export const jobAnalysisSchema = z.object({
  summary: z.string().describe("Two sentences on what the person will do."),
  seniority: z.enum(["INTERN", "JUNIOR", "MID", "SENIOR", "LEAD", "EXECUTIVE", "UNKNOWN"]),
  minYears: z.number().nullable().describe("Minimum years of experience stated in the advert, otherwise null."),
  skills: z.array(z.object({
    name: z.string().describe("Short name as a resume would list it, such as PostgreSQL."),
    aliases: z.array(z.string()).describe("Other spellings of the same skill, such as Postgres. Not related skills."),
    required: z.boolean().describe("True only when the advert presents it as a requirement."),
  })),
  responsibilities: z.array(z.string()),
  visaSponsorship: z.enum(["YES", "NO", "NOT_STATED"]),
});
export type JobAnalysis = z.infer<typeof jobAnalysisSchema>;

export function analyzeJob(ai: Ai, job: { title: string; company: string; location: string; description: string }): Promise<JobAnalysis> {
  return ai.generate({
    schema: jobAnalysisSchema,
    system:
      "You extract requirements from job adverts. Record only what the advert states. List concrete, checkable skills: " +
      "tools, languages, methods, certifications and domain knowledge. Leave out personality traits. List each skill once.",
    data: { job: `${job.title}\n${job.company}\n${job.location}\n\n${job.description}` },
    task: "Extract the requirements of this job.",
    effort: "low",
  });
}
