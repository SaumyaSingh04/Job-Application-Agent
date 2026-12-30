import { z } from "zod";
import type { Ai } from "./ai.ts";
import type { Candidate } from "./writing.ts";

export const interviewSchema = z.object({
  questions: z.array(z.object({
    question: z.string(), why: z.string().describe("What the interviewer wants to find out, in one sentence."),
    points: z.array(z.string()).describe("Facts from the candidate's own background to use in the answer. Empty when there are none."),
  })),
  topics: z.array(z.object({ topic: z.string(), reason: z.string() })).describe("What to revise, most important first."),
  toAsk: z.array(z.string()).describe("Questions the candidate can ask."),
});

export const prepareInterview = (ai: Ai, candidate: Candidate, job: { title: string; company: string; description: string }) => ai.generate({
  schema: interviewSchema,
  system:
    "You prepare a candidate for a job interview. Base everything on the job advert and the candidate facts. Give 8 to 10 likely questions, a mix of " +
    "technical and behavioural, 4 to 6 topics to revise, putting skills the job needs and the candidate lacks first, and 4 questions to ask. Never " +
    "invent experience for the candidate. Do not claim to know the company's real interview questions.",
  data: { candidate: candidate.facts, job: `${job.title}\n${job.company}\n\n${job.description}` },
  task: "Prepare the candidate for this interview.",
  effort: "medium",
});
