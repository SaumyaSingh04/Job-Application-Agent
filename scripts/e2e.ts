/**
 * End-to-end check: signs up in the real web app, reads a form with the real extension, approves it
 * and submits it to a local page. Needs `npm run services` and built web and extension packages.
 * Usage: npx tsx scripts/e2e.ts [screenshot directory]
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, type Page } from "playwright";
import { buildApp } from "../apps/api/src/app.ts";
import { createDb } from "../packages/db/src/index.ts";
import { resumeDocx } from "../packages/core/src/resume.ts";

const WEB = "http://localhost:3000";
const databaseUrl = process.env.TEST_DATABASE_URL ?? "postgresql://jobagent:jobagent@127.0.0.1:55432/jobagent_test";
const shots = process.argv[2];
const email = `e2e-${Date.now()}@example.com`;
const password = "correct horse battery";
const temp = await mkdtemp(join(tmpdir(), "job-agent-e2e-"));
const db = createDb(databaseUrl);

/** A job application page that records every submission. */
const received: string[] = [];
/** Pages opened so far, and how many there were when the first of the one-click applications arrived. */
const opened: string[] = [];
const page = (captcha: boolean) => `<!doctype html><title>Apply</title><script type="application/ld+json">{"@type":"JobPosting","title":"Platform Engineer","hiringOrganization":{"name":"Acme"}}</script>
<h1>Apply</h1><form><input name="q" type="search"></form>
<form method="post" enctype="multipart/form-data">
<label>First name <input name="first" required></label><label for="e">Email</label><input id="e" name="email" type="email" required>
<label>Resume <input name="resume" type="file" required></label>
<label for="s">Country</label><select id="s" name="country" required><option value="">Choose</option><option value="IN">India</option><option value="US">United States</option></select>
<fieldset><legend>Gender</legend><label><input type="radio" name="gender" value="f">Female</label><label><input type="radio" name="gender" value="m">Male</label></fieldset>
<label for="w">Why this job?</label><textarea id="w" name="why" required></textarea>
<div style="display:none"><label>Leave empty <input name="trap"></label></div>${captcha ? '<div class="g-recaptcha"></div>' : ""}
<button type="button">Cancel</button><button>Send application</button></form>`;
/** A form that the profile alone completes, including a searchable dropdown like the ones on Greenhouse. */
const simple = `<!doctype html><title>Quick</title><h1>Quick</h1><form method="post" enctype="multipart/form-data">
<label>Full name✱ <input name="name" required></label><label>Phone <input name="phone" type="tel" required></label><label>Notice period <input name="notice" required></label>
<label>Current location <input name="location" class="location-input" required onblur="if(!this.dataset.ok)this.value=''" oninput="setTimeout(()=>{places.innerHTML='<div class=dropdown-location>Pune, Kentucky, USA</div><div class=dropdown-location>Pune, Maharashtra, IND</div>';for(const o of places.children)o.onclick=()=>{this.dataset.ok=1;this.value=o.textContent;places.innerHTML=''}},300)"></label><div id="places"></div>
<label for="y">Why us?</label><textarea id="y" name="why"></textarea>
<div role="group" aria-labelledby="up" aria-required="true"><div id="up">Resume/CV*</div><label for="r">Attach</label><input id="r" name="resume" type="file"></div>
<div><label for="c">Country*</label><div><span id="shown"></span><input id="c" role="combobox" aria-required="true" autocomplete="off"></div><input type="hidden" name="country" id="cv"><input required tabindex="-1" aria-hidden="true" id="dummy" style="opacity:0"><ul id="list"></ul></div>
<button>Send</button></form><script>const c=document.getElementById("c"),l=document.getElementById("list");c.addEventListener("input",()=>{l.replaceChildren();if(c.value)setTimeout(()=>{for(const t of ["British Indian Ocean Territory +246","India +91"]){const o=document.createElement("li");o.setAttribute("role","option");o.textContent=t;o.onclick=()=>{document.getElementById("shown").textContent=t;document.getElementById("cv").value=t;document.getElementById("dummy").value="x";c.value="";l.replaceChildren()};l.append(o)}},300)})</script>`;
const site = createServer((request, response) => {
  response.setHeader("content-type", "text/html; charset=utf-8");
  if (request.method !== "POST" && request.url === "/closed") return response.end('<h1>Open jobs</h1><form method="post"><label>Search <input name="s"></label><button>Search</button></form>');
  if (request.method !== "POST") opened.push(request.url!);
  if (request.method !== "POST") return response.end(["/quick", "/simple"].includes(request.url!) ? simple : page(request.url!.startsWith("/captcha")));
  const chunks: Buffer[] = [];
  request.on("data", (chunk: Buffer) => chunks.push(chunk)).on("end", () => { received.push(Buffer.concat(chunks).toString("latin1")); response.end("<h1>Thank you for applying</h1>"); });
});

const mailed: { to: string; subject: string; text: string }[] = [];
/** Stands in for the worker and the AI: answers the open questions of a form a moment later. */
const answer = async (_agent: string, { runId }: { runId: string }) => {
  const { input } = await db.agentRun.findUniqueOrThrow({ where: { id: runId } });
  const { task, applicationId } = input as { task?: string; applicationId?: string };
  if (task === "ANSWERS") setTimeout(() => void (async () => {
    await db.applicationAnswer.updateMany({ where: { applicationId, question: { startsWith: "Why" } }, data: { answer: "The advert asks for PostgreSQL, which I use.", needsUser: false } });
    await db.agentRun.update({ where: { id: runId }, data: { status: "SUCCEEDED" } });
  })(), 1000);
  return {} as never;
};
const app = await buildApp({
  db, mailer: { from: email, send: async (mail) => { mailed.push(mail); } }, queue: { add: answer },
  config: { databaseUrl, redisUrl: "", port: 4000, webOrigin: WEB, storageDir: join(temp, "files"), cloudinaryUrl: "", trustedProxies: 0, cookieSecure: false },
}, { logger: false });
const web = spawn(process.execPath, [resolve("node_modules/next/dist/bin/next"), "start", "-p", "3000"], { cwd: resolve("apps/web"), stdio: ["ignore", "ignore", "inherit"] });
let browser: Awaited<ReturnType<typeof chromium.launchPersistentContext>> | undefined;

const step = (text: string) => console.log(`ok  ${text}`);
const shot = async (target: Page, name: string) => { if (shots) await target.screenshot({ path: join(shots, `${name}.png`), fullPage: true }); };

try {
  await app.listen({ port: 4000, host: "127.0.0.1" });
  await new Promise<void>((done) => site.listen(4555, "127.0.0.1", done));
  const deadline = Date.now() + 30_000;
  while (!(await fetch(`${WEB}/api/health`).then((r) => r.ok, () => false))) {
    if (Date.now() > deadline) throw new Error("The web app did not start.");
    await new Promise((r) => setTimeout(r, 300));
  }
  const extension = resolve("apps/extension/dist");
  browser = await chromium.launchPersistentContext(join(temp, "profile"), {
    channel: "chromium", headless: true, viewport: { width: 1280, height: 900 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  browser.setDefaultTimeout(10_000);

  const dash = await browser.newPage();
  const problems: string[] = [];
  dash.on("pageerror", (e) => problems.push(e.message));
  await dash.goto(WEB);
  assert.equal(await dash.getByRole("link", { name: "Continue with Google" }).getAttribute("href"), "/api/auth/google");
  await dash.getByText("Use email and password").click();
  await dash.getByRole("button", { name: "Create an account" }).click();
  await dash.getByLabel("Full name").fill("Asha Rao");
  await dash.getByLabel("Email").fill(email);
  await dash.getByLabel(/^Password/).fill(password);
  await dash.getByRole("button", { name: "Create account" }).click();
  await dash.waitForURL("**/apply");
  await dash.goto(`${WEB}/profile`);
  step("signed up through the web app");

  const resume = await resumeDocx({ fullName: "Asha Rao", email, phone: "", location: "Pune", links: {} }, { summary: "Engineer with long experience of PostgreSQL and TypeScript services.", skills: ["Go"], experience: [], education: [], certifications: [], projects: [] });
  await dash.getByLabel(/Upload a PDF or DOCX/).setInputFiles({ name: "asha.docx", mimeType: "application/octet-stream", buffer: resume });
  await dash.getByRole("link", { name: "asha.docx" }).waitFor();
  await dash.getByLabel("Skills, separated by commas").fill("Go, PostgreSQL");
  await dash.getByLabel("Salary currency").selectOption("INR");
  await dash.getByRole("button", { name: "Save profile" }).click();
  await dash.getByText("Profile saved.").waitFor();
  await dash.getByText(/^Connected\. It fills in/).waitFor();
  await shot(dash, "profile");
  await dash.getByRole("button", { name: "Disconnect everywhere" }).click();
  await dash.getByText(/^Disconnected in all browsers/).waitFor();
  await dash.goto(`${WEB}/apply`);
  await dash.getByText("Find jobs, then apply").waitFor();
  for (const end = Date.now() + 10_000; !(await db.session.count({ where: { kind: "EXTENSION", user: { email } } }));) { assert.ok(Date.now() < end, "the extension connects again after its access ended"); await new Promise((r) => setTimeout(r, 200)); }
  await dash.goto(`${WEB}/?error=google`);
  await dash.getByText("Google sign-in did not finish. Try again.").waitFor();
  step("uploaded a resume, saved the profile, and the extension connected by itself");

  await dash.goto("chrome://extensions");
  const id = await dash.evaluate(() => new Promise<string>((done) => (globalThis as any).chrome.developerPrivate.getExtensionsInfo((list: { id: string; name: string }[]) => done(list.find((e) => e.name === "Job Agent")!.id))));
  const popup = await browser.newPage();
  await popup.goto(`chrome-extension://${id}/popup.html`);
  await popup.getByRole("button", { name: "Read this form" }).waitFor();
  assert.ok(await popup.getByRole("button", { name: "Continue with Google" }).isHidden());
  /** The popup runs in a tab here, so it has to be told which tab is the application page. */
  const target = (path: string) => popup.evaluate(async (url) => {
    const { chrome } = globalThis as any;
    chrome.tabs.realQuery ??= chrome.tabs.query.bind(chrome.tabs);
    const tab = (await chrome.tabs.realQuery({})).find((t: { url?: string }) => t.url === url);
    chrome.tabs.query = async () => [tab];
  }, `http://127.0.0.1:4555${path}`);
  const press = async (name: string) => { await popup.getByRole("button", { name }).click(); await popup.waitForFunction(() => document.getElementById("status")!.textContent !== "Working..."); return (await popup.locator("#status").textContent()) ?? ""; };
  const read = async () => { const [opened] = await Promise.all([browser!.waitForEvent("page"), press("Read this form")]); await opened.getByLabel("Why this job? (required)").waitFor(); return opened; };

  const form = await browser.newPage();
  await form.goto("http://127.0.0.1:4555/apply");
  await target("/apply");
  const review = await read();
  assert.equal(await review.getByLabel("First name (required)").inputValue(), "Asha");
  assert.equal(await review.getByLabel("Email (required)").inputValue(), email);
  assert.equal(await review.getByLabel("Gender").inputValue(), "", "sensitive answers stay empty");
  assert.equal(await review.getByText("Leave empty").count(), 0, "hidden trap fields are ignored");
  assert.ok(await review.getByRole("button", { name: "Approve this submission" }).isDisabled());
  step("read the form and filled it from the profile, leaving sensitive and hidden fields alone");

  await review.getByLabel("Why this job? (required)").fill("I enjoy databases.");
  await review.getByLabel("Country (required)").selectOption("IN");
  await review.getByRole("button", { name: "Save changes" }).last().click();
  await review.getByText("Changes saved.").waitFor();
  assert.match(await press("Submit approved application"), /Approve this submission/);
  assert.equal(received.length, 0);
  step("refused to submit without approval");

  await review.getByRole("button", { name: "Approve this submission" }).click();
  await review.getByText(/^Approved until/).waitFor();
  await shot(review, "review");
  assert.match(await press("Submit approved application"), /Submit pressed/);
  await form.getByText("Thank you").waitFor();
  assert.equal(received.length, 1);
  for (const text of ["Asha", email, "I enjoy databases.", "IN", 'filename="asha.docx"']) assert.ok(received[0]!.includes(text), `submission contains ${text}`);
  step("submitted the approved values and resume once");

  await form.goto("http://127.0.0.1:4555/apply");
  assert.notEqual(await press("Submit approved application"), "");
  assert.equal(received.length, 1);
  step("did not submit a second time");

  await form.goto("http://127.0.0.1:4555/captcha");
  await target("/captcha");
  const blocked = await read();
  assert.equal(await blocked.getByRole("button", { name: "Approve this submission" }).count(), 0);
  assert.match(await press("Submit approved application"), /CAPTCHA/);
  assert.equal(received.length, 1);
  step("left a CAPTCHA page for the user to submit");

  const user = await db.user.findUniqueOrThrow({ where: { email } });
  const quick: Record<string, string> = {};
  for (const [path, title] of [["quick", "Full Stack Engineer"], ["captcha-quick", "Backend Developer"], ...[2, 3, 4, 5, 6].map((n) => [`captcha-${n}`, `Backend Developer ${n}`] as const), ["simple", "Node Developer"], ["closed", "Closed Developer"], ["unselected", "Data Engineer"]] as const) {
    const job = await db.job.create({ data: { ownerId: user.id, source: "MANUAL", dedupeKey: `${email}${path}`, title, company: "Example Co", url: `http://127.0.0.1:4555/${path}` } });
    await db.userJob.create({ data: { userId: user.id, jobId: job.id, score: 88 } });
    quick[path] = (await db.application.create({ data: { userId: user.id, jobId: job.id, applyItem: { create: { userId: user.id, status: "READY" } } } })).id;
  }
  await dash.goto(`${WEB}/apply`);
  await dash.getByLabel("Phone").fill("9876543210");
  await dash.getByLabel("City and country").fill("Pune, India");
  await dash.getByLabel("Notice period in days").fill("30");
  await dash.getByRole("button", { name: "Save details" }).click();
  await dash.getByText("Saved. These are used on every form.").waitFor();
  await popup.reload();
  assert.ok(await popup.locator("#start").isHidden(), "nothing to apply to before approval");
  assert.ok(await dash.getByRole("button", { name: "Apply to 10 jobs" }).isEnabled(), "good matches are ticked");
  await dash.getByLabel("Select Data Engineer at Example Co").uncheck();
  await shot(dash, "quick-apply");
  await dash.getByRole("button", { name: "Apply to 9 jobs" }).click();
  await dash.getByText(/^Started\./).waitFor();
  const already = opened.length;
  const worker = browser.serviceWorkers()[0]!;
  /** The tab the user looks at. It must stay the same while forms are filled in. */
  const shown = () => worker.evaluate(async () => (await (globalThis as any).chrome.tabs.query({ active: true })).map((t: { url?: string }) => t.url).join());
  const before = await shown();
  let changedTab = "", atOnce = 0;
  const watch = setInterval(() => void shown().then((now) => { if (now !== before) changedTab = now; }).catch(() => {}), 300);
  const busy = setInterval(() => { atOnce = Math.max(atOnce, browser!.pages().filter((p) => /4555\/(quick|simple|captcha-|closed)/.test(p.url())).length); if (atOnce >= 3) clearInterval(busy); }, 100);
  for (const end = Date.now() + 15_000; atOnce < 3 && Date.now() < end;) await new Promise((r) => setTimeout(r, 100));
  assert.ok(atOnce >= 3, `three forms are open at once, saw ${atOnce} (${opened.length - already} opened)`);
  // Five forms wait for the user, and the job after them is still submitted.
  await popup.getByText("Submit the 5 open forms to continue. 1 jobs left.").waitFor({ timeout: 120_000 });
  clearInterval(watch);
  assert.equal(changedTab, "", "applying does not take over the tab the user is looking at");
  assert.equal(received.length, 3);
  const notices = () => popup.evaluate(async () => Object.keys(await (globalThis as any).chrome.notifications.getAll()).length);
  assert.equal(await notices(), 5, "one notification for each form that needs the user");
  for (const text of ["Asha Rao", "9876543210", "30 days", "India +91", "Pune, Maharashtra, IND", "The advert asks for PostgreSQL", 'filename="asha.docx"']) assert.ok(received[1]!.includes(text), `quick submission contains ${text}`);
  const state = async (path: string) => db.application.findUniqueOrThrow({ where: { id: quick[path] }, include: { applyItem: true } });
  assert.equal((await state("quick")).status, "APPLIED");
  assert.equal((await state("simple")).status, "APPLIED");
  const closed = await state("closed");
  assert.equal(closed.status, "SAVED");
  assert.match(closed.applyItem!.detail, /No application form was found/);
  assert.equal((await state("unselected")).applyItem!.status, "READY");
  const waiting = await state("captcha-quick");
  assert.equal(waiting.applyItem!.status, "NEEDS_USER");
  assert.match(waiting.applyItem!.detail, /^Filled in and checked\. Only Submit is left: .*press it yourself\.$/);
  step("applied to the ticked jobs with one click on the web page, answered the company's question, and left the CAPTCHA page for the user");

  const left = browser.pages().find((p) => p.url().endsWith("/captcha-quick"))!;
  assert.equal(await left.locator("[name=first]").inputValue(), "Asha");
  assert.equal(await left.locator("[name=country]").inputValue(), "IN");
  assert.equal(await left.locator("[name=why]").inputValue(), "The advert asks for PostgreSQL, which I use.");
  await worker.evaluate(async (url) => {
    const { chrome } = globalThis as any;
    const tab = (await chrome.tabs.query({})).find((t: { url?: string }) => t.url === url);
    chrome.notifications.onClicked.dispatch(`open-${tab.id}`);
  }, left.url());
  for (const end = Date.now() + 5000; !(await shown()).includes("/captcha-quick");) { assert.ok(Date.now() < end, "a click on the notification shows the form"); await new Promise((r) => setTimeout(r, 100)); }
  step("stayed in the background with three forms at a time, and opened a form when its notification was clicked");
  await left.getByRole("button", { name: "Send application" }).click();
  await left.getByText("Thank you for applying").waitFor();
  for (const end = Date.now() + 10_000; (await state("captcha-quick")).status !== "APPLIED";) { assert.ok(Date.now() < end, "the user's own submission is noticed"); await new Promise((r) => setTimeout(r, 300)); }
  if (!left.isClosed()) await left.waitForEvent("close");
  await popup.getByText(/^Done\. Submitted: 2\./).waitFor({ timeout: 30_000 });
  assert.equal(await notices(), 5);
  const morning = () => worker.evaluate(async () => { const { chrome } = globalThis as any; chrome.alarms.onAlarm.dispatch({ name: "morning" }); await new Promise((r) => setTimeout(r, 1500)); return "morning" in (await chrome.notifications.getAll()); });
  assert.equal(await morning(), false);
  await db.agentRun.create({ data: { userId: user.id, agent: "FINDER", status: "SUCCEEDED", input: { hunt: "DAILY" }, output: { prepared: 12 } } });
  assert.equal(await morning(), true, "the user is told about the morning's jobs");
  await worker.evaluate(() => (globalThis as any).chrome.notifications.clear("morning"));
  assert.equal(await morning(), false, "and only once");
  step("told the user once that the morning's jobs are ready");
  step("noticed when the user submitted a form, closed its tab, and opened the one that was waiting");
  for (const [i, status] of (["APPLIED", "APPLIED", "INTERVIEW", "REJECTED"] as const).entries()) {
    const job = await db.job.create({ data: { ownerId: user.id, source: "MANUAL", dedupeKey: `${email}${i}`, title: `Backend Engineer ${i + 1}`, company: "Example Co", location: "Pune", url: "https://example.com" } });
    await db.userJob.create({ data: { userId: user.id, jobId: job.id, score: 90 - i * 13 } });
    await db.application.create({ data: { userId: user.id, jobId: job.id, status, appliedAt: new Date(Date.now() - i * 9 * 86_400_000) } });
  }
  const last = await db.application.findFirstOrThrow({ where: { userId: user.id, status: "INTERVIEW" } });
  const recipient = "careers@example.com";
  await db.application.update({ where: { id: last.id }, data: { contacts: [{ email: recipient, kind: "HIRING", source: "https://example.com/careers" }],
    documents: { create: { type: "INTERVIEW_PREP", version: 1, content: { questions: [{ question: "Why Go?", why: "The advert asks for it.", points: ["Four years of Go"] }], topics: [{ topic: "Queues", reason: "In the advert" }], toAsk: ["How do you ship?"] } } } } });
  await db.outreachEmail.create({ data: { userId: user.id, applicationId: last.id, recipient, subject: "Backend role", body: "Hello,\n\nI use Go." } });
  await dash.goto(`${WEB}/applications/${last.id}`);
  await dash.getByText("Why Go?").click();
  await dash.getByText("Four years of Go").waitFor();
  await dash.getByLabel("Subject").fill("Backend role in Pune");
  assert.ok(await dash.getByRole("button", { name: `Approve and send from ${email}` }).isDisabled(), "an unsaved email cannot be sent");
  await dash.getByRole("button", { name: "Save changes" }).click();
  await shot(dash, "application");
  await dash.getByRole("button", { name: `Approve and send from ${email}`, disabled: false }).click();
  await dash.getByText(`Sent to ${recipient}`).waitFor();
  assert.deepEqual(mailed.map((m) => [m.to, m.subject]), [[recipient, "Backend role in Pune"]]);
  step("showed interview preparation, and sent an email only after approval");

  mailed.length = 0;
  const byEmail: string[] = [];
  for (const [i, company] of ["Mail One", "Mail Two", "Mail Three"].entries()) {
    const to = `jobs${i}@example.com`;
    const job = await db.job.create({ data: { ownerId: user.id, source: "MANUAL", dedupeKey: `${email}mail${i}`, title: "Go Developer", company, location: "Pune", url: "https://example.com", description: `Send your resume to ${to}` } });
    await db.userJob.create({ data: { userId: user.id, jobId: job.id, score: 80 - i } });
    const { id } = await db.application.create({ data: { userId: user.id, jobId: job.id, contacts: [{ email: to, kind: "HIRING", source: "https://example.com" }] } });
    await db.outreachEmail.create({ data: { userId: user.id, applicationId: id, recipient: to, subject: "Go role", body: "Hello,\n\nI use Go.", warnings: i === 2 ? ["Check this number: 40"] : [] } });
    byEmail.push(id);
  }
  await dash.goto(`${WEB}/apply`);
  await dash.getByRole("button", { name: /^By email/ }).click();
  await dash.getByRole("button", { name: "Send 2 emails" }).waitFor();
  const card = dash.getByRole("listitem").filter({ hasText: "Mail Two" });
  await card.getByText("Read or change the email").click();
  await card.getByLabel("Subject").fill("Go role in Pune");
  await dash.getByRole("button", { name: "Send 1 email" }).waitFor();
  await card.getByRole("button", { name: "Save changes" }).click();
  await dash.getByRole("button", { name: "Send 2 emails" }).waitFor();
  await shot(dash, "email-apply");
  assert.equal(mailed.length, 0, "nothing is sent before the click");
  await dash.getByRole("button", { name: "Send 2 emails" }).click();
  await dash.getByText("Sent 2 applications with your resume").waitFor();
  assert.deepEqual(mailed.map((m) => [m.to, m.subject]), [["jobs0@example.com", "Go role"], ["jobs1@example.com", "Go role in Pune"]]);
  assert.deepEqual((await Promise.all(byEmail.map((id) => db.application.findUniqueOrThrow({ where: { id } })))).map((a) => a.status), ["APPLIED", "APPLIED", "SAVED"]);
  step("sent the ticked applications by email with one click, and left the one to check");

  await dash.goto(`${WEB}/jobs`);
  await dash.getByText("Backend Engineer 1").first().waitFor();
  const place = dash.getByLabel("Filter by place");
  await place.fill("London");
  await place.press("Enter");
  await dash.getByText("Backend Engineer 1").first().waitFor({ state: "detached" });
  await dash.getByRole("button", { name: "Remove London" }).click();
  await place.fill("India");
  await place.press("Enter");
  await dash.getByText("Backend Engineer 1").first().waitFor();
  step("filtered jobs by country and city");

  for (const path of ["apply", "dashboard", "jobs", "searches", "applications"]) {
    await dash.goto(`${WEB}/${path}`);
    await dash.getByRole("heading", { level: 1 }).waitFor();
    await dash.waitForLoadState("networkidle");
    assert.equal(await dash.getByRole("alert").filter({ hasText: /\S/ }).count(), 0, `${path} shows no error`);
    await shot(dash, path);
  }
  await dash.setViewportSize({ width: 390, height: 800 });
  for (const path of ["dashboard", "apply", "jobs", `applications/${last.id}`]) {
    await dash.goto(`${WEB}/${path}`);
    await dash.waitForLoadState("networkidle");
    assert.ok(await dash.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scrolling on a phone: ${path}`);
    await shot(dash, `${path.split("/")[0]}-phone`);
  }
  assert.deepEqual(problems, []);
  step("every page loads without errors");
} finally {
  await browser?.close();
  web.kill();
  site.close();
  const user = await db.user.findUnique({ where: { email } });
  if (user) {
    await db.application.deleteMany({ where: { userId: user.id } });
    await db.job.deleteMany({ where: { ownerId: user.id } });
    await db.user.delete({ where: { id: user.id } });
  }
  await app.close();
  await db.$disconnect();
  await rm(temp, { recursive: true, force: true, maxRetries: 5 });
}
