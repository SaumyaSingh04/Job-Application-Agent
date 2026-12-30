import { fillTab, inPage, isBlocked, loadSettings, request, tabKey, type Progress, type QueueItem, type Review } from "./client.ts";
import { readPage, submitPage, verifyPage } from "./page.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = (text: string, error = false) => { $("status").textContent = text; $("status").className = error ? "error" : ""; };
let settings = await loadSettings();
let queue: QueueItem[] = [];

async function currentTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url || !/^https?:/.test(tab.url)) throw new Error("Open a job application page first.");
  if (isBlocked(tab.url)) {
    throw new Error("This site does not allow application assistants. Apply here yourself, then update the status in Job Agent.");
  }
  return { id: tab.id, key: tabKey(tab.id) };
}

async function loadReview(tab: { key: string }) {
  const id = (await chrome.storage.session.get(tab.key))[tab.key] as string | undefined;
  if (!id) throw new Error("Read this form first.");
  return (await request(`/applications/${id}/form`)).json() as Promise<Review>;
}

async function read() {
  const tab = await currentTab();
  const page = await inPage(tab.id, readPage);
  if (!page.form) throw new Error("No application form was found on this page.");
  const application = await (await request("/applications/from-page", "POST", { url: page.form.url, title: page.title, company: page.company })).json();
  await request(`/applications/${application.id}/form`, "PUT", page.form);
  await chrome.storage.session.set({ [tab.key]: application.id });
  await chrome.tabs.create({ url: `${settings.webUrl}/applications/${application.id}` });
}

async function fill() {
  const tab = await currentTab();
  const review = await loadReview(tab);
  return { tab, review, ...(await fillTab(tab.id, review)) };
}

async function fillOnly() {
  const { failed } = await fill();
  status(failed.length ? `Filled in, except: ${failed.join(", ")}` : "Filled in. Nothing has been submitted.");
}

async function submit() {
  const { tab, review, values, failed } = await fill();
  if (review.plan.captcha) return status("Filled in. This site uses a CAPTCHA, so press submit on the page yourself.");
  if (!review.approvedUntil) throw new Error("Approve this submission in the dashboard first.");
  const wrong = [...new Set([...failed, ...(await inPage(tab.id, verifyPage, review.plan.url, values))])];
  if (wrong.length) throw new Error(`Not submitted. These do not match what you approved: ${wrong.join(", ")}`);
  await request(`/applications/${review.applicationId}/submit`, "POST", { planHash: review.planHash });
  const result = await inPage(tab.id, submitPage);
  if (result !== "submitted") throw new Error(result === "invalid" ? "The site rejected a value. Check the highlighted field." : "No submit button was found. Submit the form yourself.");
  status("Submit pressed. Check that the site confirms it, then check the status in Job Agent.");
}

function action(id: string, run: () => Promise<void>) {
  $(id).addEventListener("click", async () => {
    const buttons = document.querySelectorAll("button");
    buttons.forEach((b) => { b.disabled = true; });
    status("Working...");
    try { await run(); if ($("status").textContent === "Working...") status(""); } catch (e) { status(e instanceof Error ? e.message : "Something went wrong.", true); }
    buttons.forEach((b) => { b.disabled = false; });
  });
}

/** The work happens in the background script, because this popup closes as soon as another window is used. */
async function start() {
  // Chrome only shows its permission question right after a click, so this comes first.
  const origins = [...new Set(queue.map((item) => `${new URL(item.formUrl).origin.replace(/:\d+$/, "")}/*`))];
  if (!(await chrome.permissions.request({ origins }))) throw new Error("Chrome needs permission to fill in forms on these sites.");
  const { error } = await chrome.runtime.sendMessage({ type: "start" }) as { error?: string };
  if (error) throw new Error(error);
}

const showProgress = (progress?: Progress) => {
  if (progress?.text) status(progress.text);
  $<HTMLButtonElement>("start").disabled = !!progress?.running;
};
async function loadQueue() {
  queue = settings.token ? await (await request("/hunt/queue")).json() : [];
  $("start").hidden = !queue.length;
  $("start").textContent = `Apply to ${queue.length} approved ${queue.length === 1 ? "job" : "jobs"}`;
}

$<HTMLInputElement>("web").value = settings.webUrl;
function showConnection() { $("connect").hidden = !!settings.token; $("tools").hidden = !settings.token; }
showConnection();
// Signing in on the website also connects this extension: see bridge.ts.
chrome.storage.local.onChanged.addListener(async () => { settings = await loadSettings(); showConnection(); void loadQueue().catch(() => {}); });
action("connect", async () => { await chrome.tabs.create({ url: `${settings.webUrl}/api/auth/google` }); });

chrome.storage.session.onChanged.addListener((changes) => { if (changes.progress) { showProgress(changes.progress.newValue as Progress); void loadQueue().catch(() => {}); } });
action("start", start);
action("read", read);
action("fill", fillOnly);
action("submit", submit);
action("save", async () => {
  const web = new URL($<HTMLInputElement>("web").value);
  const local = ["localhost", "127.0.0.1"].includes(web.hostname);
  if (web.protocol !== "https:" && !local) throw new Error("Use an https address.");
  if (!local && !(await chrome.permissions.request({ origins: [`${web.origin}/*`] }))) throw new Error("Chrome needs permission to reach this address.");
  // Access to one server must never be sent to another.
  settings = { webUrl: web.origin, apiUrl: `${web.origin}/api`, token: web.origin === settings.webUrl ? settings.token : "" };
  await chrome.storage.local.set(settings);
  showConnection();
  await loadQueue();
  status("Settings saved.");
});
await loadQueue().catch((e: Error) => status(e.message, true));
showProgress((await chrome.storage.session.get("progress")).progress as Progress | undefined);
