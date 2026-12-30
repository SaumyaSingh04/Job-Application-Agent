import { z } from "zod";
import type { Ai } from "./ai.ts";
import { unsupportedNumbers } from "./resume.ts";

export interface Candidate {
  /** Everything the model may state about the person. */
  facts: string;
}

export async function writeCoverLetter(ai: Ai, candidate: Candidate, job: { title: string; company: string; description: string }) {
  const { paragraphs } = await ai.generate({
    schema: z.object({ paragraphs: z.array(z.string()).describe("Greeting first, then the body. No signature.") }),
    system:
      "You write cover letters of 180 to 280 words. Connect two or three facts about the candidate to what this job needs. State only " +
      "facts given about the candidate. Do not claim personal feelings about the company or knowledge of it beyond the advert. " +
      "Write plainly, without cliches. If the hiring manager's name is not given, open with \"Dear hiring team,\".",
    data: { candidate: candidate.facts, job: `${job.title}\n${job.company}\n\n${job.description}` },
    task: "Write the cover letter.",
    effort: "high",
  });
  const invented = unsupportedNumbers(paragraphs.join("\n"), `${candidate.facts}\n${job.description}`);
  return { paragraphs, warnings: invented.map((n) => `Check "${n}": it is not in your resume, your profile or the job advert.`) };
}

/** Questions about protected or sensitive matters. Only the person may answer these. */
const SENSITIVE =
  /\b(gender|sex|pronouns?|race|racial|ethnic\w*|hispanic|latin[oax]|disab\w+|veterans?|military|sexual|orientation|lgbt\w*|transgender|religio\w+|caste|pregnan\w+|marital|married|age|date of birth|birth ?date|dob|criminal|convict\w*|felony|arrest\w*|medical|health|genetic|passport|aadha+r|pan (?:card|number)|social security|ssn|national id\w*|signature|i (?:certify|agree|consent|acknowledge)|consent|password)\b/i;

export const isSensitive = (question: string) => SENSITIVE.test(question);

export interface DraftAnswer { question: string; answer: string; needsUser: boolean }

export async function answerQuestions(ai: Ai, candidate: Candidate, job: { title: string; company: string; description: string }, questions: string[], options: Record<string, string[]> = {}): Promise<DraftAnswer[]> {
  const open = questions.filter((question) => !isSensitive(question));
  const drafts = open.length === 0 ? [] : (await ai.generate({
    schema: z.object({ answers: z.array(z.object({
      index: z.number().int(),
      supported: z.boolean().describe("False when the candidate facts do not contain the answer."),
      answer: z.string().describe("Empty when supported is false."),
    })) }),
    system:
      "You draft answers to job application questions in the first person. Use only the candidate facts. If they do not contain the answer, " +
      "set supported to false instead of guessing. This always applies to salary, start dates, work authorization, relocation and references " +
      "unless the facts state them. Questions about interest in the company or role are supported: answer by connecting the candidate's real work " +
      "to what the advert says, without inventing personal history or experience with the company's products. Answer short factual questions with just the fact, " +
      "and open questions in one or two short, plain sentences of at most 35 words in total. Write more only if the question itself asks for a longer answer. If a question has options, answer with the exact text of one option.",
    data: {
      candidate: candidate.facts,
      job: `${job.title}\n${job.company}\n\n${job.description}`,
      questions: JSON.stringify(open.map((question, index) => ({ index, question, ...(options[question] ? { options: options[question] } : {}) }))),
    },
    task: "Draft an answer for each question, identified by its index.",
  })).answers;

  return questions.map((question) => {
    const draft = drafts.find((d) => d.index === open.indexOf(question));
    const text = !isSensitive(question) && draft?.supported ? draft.answer.trim() : "";
    // A figure that is in none of the sources was made up, so the person has to answer.
    const known = [candidate.facts, job.title, job.company, job.description, question, ...(options[question] ?? [])].join("\n");
    const answer = unsupportedNumbers(text, known).length ? "" : text;
    return { question, answer, needsUser: !answer };
  });
}
