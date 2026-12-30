import { fillTab, inPage, isBlocked, loadSettings, request, tabKey, type Progress, type QueueItem, type Review } from "./client.ts";
import { isConfirmed, readPage, showSubmit, submitPage, verifyPage, type PageInfo } from "./page.ts";

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const report = (progress: Progress) => chrome.storage.session.set({ progress });
let running = false;

chrome.runtime.onMessage.addListener((message: { type?: string }, sender, reply) => {
  if (sender.id !== chrome.runtime.id || message.type !== "start") return;
  void begin().then(() => reply({}), (error: unknown) => reply({ error: error instanceof Error ? error.message : "Something went wrong." }));
  return true; // The reply comes later.
});

async function begin() {
  if (running) return;
  running = true;
  try {
    const items: QueueItem[] = await (await request("/hunt/queue")).json();
    if (!items.length) throw new Error("The extension found nothing to apply to. It may be connected to another account: press Reconnect.");
    void applyToAll(items);
  } catch (error) {
    running = false;
    throw error;
  }
}

/** Forms left open for the user. Only a few at a time, because each tab needs memory. */
const MAX_OPEN = 5;
const openKey = (tabId: number) => `open-${tabId}`;
const openTabs = async () => Object.keys(await chrome.storage.session.get(null)).filter((key) => key.startsWith("open-")).map((key) => Number(key.slice(5)));
/** Tabs that have or will get one of the places for forms that wait. */
const places = new Set<number>();
async function takePlace(tabId: number): Promise<boolean> {
  const taken = new Set([...await openTabs(), ...places]);
  if (taken.size >= MAX_OPEN) return false;
  places.add(tabId);
  return true;
}
const notify = (key: string, title: string, message: string) => chrome.notifications.create(key, {
  type: "basic", iconUrl: chrome.runtime.getURL("icon.png"), title, message: message.slice(0, 300), requireInteraction: true,
}).catch(() => {}); // Notifications may be off. The open tab and the web page still show it.
/** Leaves the tab for the user and tells them why. It stays in the background, so that it does not interrupt them. */
async function leaveOpen(tabId: number, item: QueueItem, reason: string) {
  await chrome.storage.session.set({ [openKey(tabId)]: true });
  await notify(openKey(tabId), `Your turn: ${item.company}`, `${item.title}\n${reason}`);
}
chrome.notifications.onClicked.addListener((key) => void (async () => {
  await chrome.notifications.clear(key);
  if (key === MORNING) { await chrome.tabs.create({ url: `${(await loadSettings()).webUrl}/apply` }); return; }
  const tab = await chrome.tabs.update(Number(key.slice(5)), { active: true });
  if (tab?.windowId) await chrome.windows.update(tab.windowId, { focused: true });
})().catch(() => {})); // The tab may have been closed.

/** Tells the user once when the daily search has put new jobs on the Apply page. */
const MORNING = "morning";
void chrome.alarms.get(MORNING).then(async (alarm) => { if (!alarm) await chrome.alarms.create(MORNING, { delayInMinutes: 1, periodInMinutes: 15 }); });
chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === MORNING) void checkMorning().catch(() => {}); }); // Job Agent may not be running yet.
async function checkMorning() {
  if (!(await loadSettings()).token) return;
  const { runId, prepared }: { runId: string | null; prepared: number } = await (await request("/hunt/morning")).json();
  if (!runId || (await chrome.storage.local.get(MORNING))[MORNING] === runId) return;
  await chrome.storage.local.set({ [MORNING]: runId });
  if (prepared) await notify(MORNING, "Your jobs for today are ready", `${prepared} new ${prepared === 1 ? "job" : "jobs"} to review. Click to open them, then press Apply.`);
}

/** Closes a form that was sent and shows the next one that is waiting. */
async function finishTab(tabId: number) {
  const wasShown = (await chrome.tabs.get(tabId)).active;
  await chrome.storage.session.remove(openKey(tabId));
  await chrome.notifications.clear(openKey(tabId));
  const [next] = await openTabs();
  if (next && wasShown) await chrome.tabs.update(next, { active: true });
  await chrome.tabs.remove(tabId);
}

/** Marks an application as applied when its tab shows the site's confirmation, also after the user pressed submit. */
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status !== "complete" && !change.url) return;
  void (async () => {
    const id = (await chrome.storage.session.get(tabKey(tabId)))[tabKey(tabId)] as string | undefined;
    if (!id) return;
    await pause(1500);
    if (await confirm(tabId, id) && (await openTabs()).includes(tabId)) { await pause(1500); await finishTab(tabId); }
  })().catch(() => {}); // The tab may have been closed or moved to a page the extension cannot read.
});
chrome.tabs.onRemoved.addListener((tabId) => {
  places.delete(tabId);
  void chrome.storage.session.remove([tabKey(tabId), openKey(tabId)]);
  void chrome.notifications.clear(openKey(tabId));
});

async function confirm(tabId: number, applicationId: string): Promise<boolean> {
  if (!(await inPage(tabId, isConfirmed))) return false;
  await request(`/applications/${applicationId}/confirm`, "POST", {});
  await chrome.storage.session.remove(tabKey(tabId));
  return true;
}

/** Forms that are filled in at the same time. */
const PARALLEL = 3;
async function applyToAll(items: QueueItem[]) {
  const done = { sent: 0, waiting: 0 };
  const later: QueueItem[] = [];
  const isFull = async () => (await openTabs()).length >= MAX_OPEN;
  const next = async (item: QueueItem) => {
    const problem = await apply(item).catch((error: unknown) => (error instanceof Error ? error.message : "Something went wrong."));
    if (problem === LATER) { later.push(item); return; }
    if (problem) await request(`/hunt/queue/${item.applicationId}/needs-user`, "POST", { detail: problem.slice(0, 1000) });
    done[problem ? "waiting" : "sent"]++;
  };
  try {
    // Forms that need nobody are sent first. Those that need the user wait for a free place.
    const queue = [...items.entries()];
    const results = await Promise.allSettled(Array.from({ length: PARALLEL }, async () => {
      for (let entry = queue.shift(); entry; entry = queue.shift()) {
        await report({ running: true, text: `${entry[0] + 1} of ${items.length}: ${entry[1].title}, ${entry[1].company}` });
        await next(entry[1]);
      }
    }));
    const failed = results.find((r) => r.status === "rejected");
    if (failed) throw failed.reason;
    while (later.length) {
      if (await isFull()) {
        await report({ running: true, text: `Submit the ${MAX_OPEN} open forms to continue. ${later.length} jobs left.` });
        await pause(2000);
        continue;
      }
      const item = later.shift()!;
      await report({ running: true, text: `${item.title}, ${item.company}. ${later.length} jobs left after this.` });
      await next(item);
    }
    await report({ running: false, text: `Done. Submitted: ${done.sent}. Waiting for you in open tabs: ${done.waiting}.` });
  } catch (error) {
    await report({ running: false, text: error instanceof Error ? error.message : "Something went wrong." });
  } finally {
    running = false;
  }
}

/**
 * Fills in one application and submits it if allowed. Returns what the user still has to do, or "" when it was sent.
 * When too many forms already wait for the user, one that needs them is closed again and LATER is returned.
 */
async function apply(item: QueueItem): Promise<string> {
  if (isBlocked(item.formUrl)) return "This site does not allow application assistants.";
  const { id: tabId } = await chrome.tabs.create({ url: item.formUrl, active: false });
  if (!tabId) return "The page could not be opened.";
  const problem = await fillAndSend(tabId, item).catch(async (error: unknown) => { await leaveOpen(tabId, item, "Something went wrong. Check the open tab.").catch(() => {}); throw error; });
  // The tab may have been closed by the user.
  if (problem === NO_FORM || problem === LATER) await chrome.tabs.remove(tabId).catch(() => {});
  else if (problem) await leaveOpen(tabId, item, problem).catch(() => {});
  else await finishTab(tabId).catch(() => {});
  return problem;
}

const ANSWER_TIME = 4 * 60_000;
const NO_FORM = "No application form was found. The job may be closed, so its tab was closed.";
const LATER = "later";
async function fillAndSend(tabId: number, item: QueueItem): Promise<string> {
  const page = await waitForForm(tabId);
  if (!page?.form) return NO_FORM;
  if (page.form.captcha && !(await takePlace(tabId))) return LATER;

  const plan = async (): Promise<Review & { maySubmit: boolean; writing: boolean; unanswered: string[] }> => (await request(`/hunt/queue/${item.applicationId}/form`, "POST", page.form)).json();
  let review = await plan();
  // The answers to the company's questions are written in the background. A slow AI must not hold up the other jobs.
  for (const deadline = Date.now() + ANSWER_TIME; review.writing && Date.now() < deadline; review = await plan()) await pause(3000);
  await chrome.storage.session.set({ [tabKey(tabId)]: item.applicationId });
  const { values, failed } = await fillTab(tabId, review);
  const open = [...new Set([...review.missing, ...failed])].map((label) => label.replace(/[\s*✱]+$/, "").slice(0, 80));
  if (open.length && !places.has(tabId) && !(await takePlace(tabId))) return LATER;
  if (open.length) return `Filled in. Complete these in the open tab, then submit: ${open.join(", ")}`;
  if (!review.maySubmit) {
    // Read back from the page, so that the user does not have to compare every answer.
    await pause(1500);
    const changed = await inPage(tabId, verifyPage, review.plan.url, values);
    if (changed.length) return `Filled in, but check these before you submit: ${changed.join(", ")}`;
    await inPage(tabId, showSubmit);
    const blank = review.unanswered.length ? ` Left empty: ${review.unanswered.map((label) => label.slice(0, 80)).join(", ")}` : "";
    return `Filled in and checked. Only Submit is left: the site uses a CAPTCHA, so press it yourself.${blank}`;
  }
  const wrong = await inPage(tabId, verifyPage, review.plan.url, values);
  if (wrong.length) return `Not submitted, because these did not keep the approved value: ${wrong.join(", ")}`;

  await request(`/hunt/queue/${item.applicationId}/submit`, "POST", { planHash: review.planHash });
  const result = await inPage(tabId, submitPage);
  if (result !== "submitted") return result === "invalid" ? "The site rejected a value. Check the open tab." : "No submit button was found. Submit the form in the open tab.";
  for (let i = 0; i < 10; i++) {
    await pause(1000);
    // Fails while the next page is still loading.
    if (await confirm(tabId, item.applicationId).catch(() => false)) return "";
    if (!(await chrome.storage.session.get(tabKey(tabId)))[tabKey(tabId)]) return ""; // Confirmed by the tab listener.
  }
  return "Submit was pressed, but the site did not confirm it. Check the open tab before trying again.";
}

/** Waits until the page has loaded and its form has stopped growing. */
async function waitForForm(tabId: number): Promise<PageInfo | null> {
  let previous = 0;
  for (const deadline = Date.now() + 45_000; Date.now() < deadline; await pause(1000)) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status !== "complete") continue;
    const page = await inPage(tabId, readPage);
    // A closed job shows a list of other jobs instead, whose search box is not an application form.
    const applies = page?.form?.fields.some((f) => f.type === "file" || f.type === "email" || /e-?mail/i.test(f.label));
    const size = applies ? page!.form!.fields.length : 0;
    if (size && size === previous) return page;
    previous = size;
  }
  return null;
}
