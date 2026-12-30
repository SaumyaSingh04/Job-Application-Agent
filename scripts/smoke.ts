/** Starts the real API and worker, runs a live search, prepares one application with quick apply and removes its data. With a key this uses a few cents of AI credit. Usage: npx tsx scripts/smoke.ts */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { resumeDocx } from "../packages/core/src/resume.ts";

const origin = "http://localhost:3000";
const base = "http://127.0.0.1:4000";
const env = { ...process.env, DATABASE_URL: "postgresql://jobagent:jobagent@127.0.0.1:55432/jobagent_test", REDIS_URL: "redis://127.0.0.1:56379/1", WEB_ORIGIN: origin, SMTP_URL: "", MAIL_FROM: "" };
const start = (file: string) => spawn(process.execPath, ["--import", "tsx", file], { env, stdio: ["ignore", "pipe", "inherit"] });
const api = start("apps/api/src/server.ts");
const worker = start("apps/worker/src/main.ts");
let workerLog = "";
worker.stdout.on("data", (chunk) => { workerLog += chunk; });
api.stdout.resume();
let cookie = "";
const call = async (method: string, path: string, body?: object | FormData) => {
  const response = await fetch(base + path, { method, headers: { origin, cookie, ...(body && !(body instanceof FormData) ? { "content-type": "application/json" } : {}) }, body: body instanceof FormData ? body : body && JSON.stringify(body) });
  cookie ||= response.headers.get("set-cookie")?.split(";")[0] ?? "";
  const text = await response.text();
  assert.ok(response.ok, `${method} ${path}: ${response.status} ${text}`);
  return text ? JSON.parse(text) : null;
};
const until = async <T>(what: string, check: () => Promise<T | false>) => {
  for (const deadline = Date.now() + 240_000; Date.now() < deadline; await new Promise((r) => setTimeout(r, 400))) { const value = await check(); if (value) return value; }
  throw new Error(`Timed out waiting for ${what}.`);
};
const password = "correct horse battery";
try {
  await until("the API", () => fetch(`${base}/health`).then((r) => r.ok, () => false));
  await until("the worker", async () => workerLog.includes("Worker ready."));
  await call("POST", "/auth/register", { email: `smoke-${Date.now()}@example.com`, password, fullName: "Smoke Test" });
  await call("PATCH", "/profile", { skills: ["Java", "Ruby", "AWS"], desiredTitles: ["Software Engineer"] });
  const finish = (id: string) => until("the run", async () => { const run = await call("GET", `/runs/${id}`); return ["SUCCEEDED", "FAILED"].includes(run.status) && run; });
  const search = await call("POST", "/searches", { name: "Live", source: "GREENHOUSE", board: "stripe", keywords: "software engineer" });
  const run = await finish((await call("POST", `/searches/${search.id}/run`)).id);
  console.log("search:", run.status, JSON.stringify(run.output), run.error ?? "");
  assert.equal(run.status, "SUCCEEDED");
  const { total, items } = await call("GET", "/jobs?sort=score&pageSize=3");
  for (const job of items) console.log(`  ${job.score}%  ${job.title} | ${job.location}`);
  assert.ok(total > 0 && items[0].score !== null);
  await call("PATCH", "/profile", { skills: [], desiredTitles: [] });
  const resume = await resumeDocx({ fullName: "Smoke Test", email: "smoke@example.com", phone: "+91 98765 43210", location: "Pune, India", links: {} }, {
    summary: "Full stack developer with four years of experience building web applications.", skills: ["JavaScript", "TypeScript", "React", "Node.js", "PostgreSQL", "AWS"],
    experience: [{ employer: "Example Software", title: "Full Stack Developer", location: "Pune", start: "June 2022", end: "Present", bullets: ["Built React and Node.js services used by the billing team.", "Moved reporting queries to PostgreSQL."] }],
    education: [{ institution: "Pune University", qualification: "BE Computer Engineering", dates: "2018 to 2022" }], certifications: [], projects: [],
  });
  const upload = new FormData();
  upload.append("file", new Blob([new Uint8Array(resume)]), "smoke.docx");
  await call("POST", "/resumes", upload);
  const began = Date.now();
  const quick = await finish((await call("POST", "/hunt", { role: "Full stack developer", location: "India", count: 1 })).id);
  console.log(`quick apply: ${quick.status} in ${Math.round((Date.now() - began) / 1000)} s`, JSON.stringify(quick.output), quick.error ?? "");
  assert.equal(quick.status, "SUCCEEDED");
  const review = await until("the application", async () => { const data = await call("GET", "/hunt"); return data.items.every((i: any) => i.status !== "PREPARING") && data; });
  console.log("profile:", JSON.stringify({ phone: review.profile.phone, location: review.profile.location, years: review.profile.yearsExperience, skills: review.profile.skills }));
  for (const i of review.items) console.log(`  ${i.score}% ${i.job.title} | ${i.job.company} | ${i.job.location} | ${i.status} ${i.detail}\n  ${i.formUrl}\n  resume: ${i.resume?.content.summary}\n  letter: ${i.letter?.content.paragraphs.join(" ").slice(0, 400)}`);
  const advert = { title: "Full Stack Developer", company: "Example Company", location: "Pune, India", url: "https://example.com/jobs/1", description: "We need a full stack developer for our billing product. You will build React screens and Node.js services, write PostgreSQL queries, and run them on AWS. Three years of experience. Kubernetes is a plus. Write to careers@example.com." };
  const { id: jobId } = await call("POST", "/jobs", advert);
  const path = `/applications/${(await call("POST", "/applications", { jobId })).id}`;
  const site = await finish((await call("POST", `${path}/contacts`, { website: "https://posthog.com" })).id);
  console.log("company site:", site.status, JSON.stringify(site.output), site.error ?? "");
  const { contacts } = await call("GET", `${path}/outreach`);
  console.log("  published addresses:", contacts.map((c: any) => `${c.kind} ${c.email} (${c.source})`).join(", "));
  // Only drafts. Mail settings are cleared above, so nothing can be sent.
  const [interview, draft] = await Promise.all([call("POST", `${path}/interview`), call("POST", `${path}/emails`, { recipient: "careers@example.com" })].map(async (r) => finish((await r).id)));
  for (const r of [interview, draft]) assert.equal(r.status, "SUCCEEDED", r.error);
  const { documents } = await call("GET", path);
  const prep = documents.find((d: any) => d.type === "INTERVIEW_PREP").content;
  console.log(`interview: ${prep.questions.length} questions, first: ${JSON.stringify(prep.questions[0])}`);
  const { emails: [mail] } = await call("GET", `${path}/outreach`);
  console.log(`email draft to ${mail.recipient}: ${mail.subject}\n${mail.body}\nwarnings: ${mail.warnings.join(" ")}`);
  const runs = await call("GET", "/runs");
  console.log("AI tokens:", JSON.stringify({ input: runs.reduce((n: number, r: any) => n + r.inputTokens, 0), output: runs.reduce((n: number, r: any) => n + r.outputTokens, 0) }));
} finally {
  if (cookie) await call("DELETE", "/auth/account", { password }).catch((e) => console.error(e.message));
  api.kill(); worker.kill();
}
