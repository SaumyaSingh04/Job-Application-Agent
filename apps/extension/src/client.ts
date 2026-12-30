import type { FormPlan } from "@job-agent/core/form";
import { fillPage, type FileData } from "./page.ts";

export interface Review { applicationId: string; plan: FormPlan; planHash: string; missing: string[]; approvedUntil: string | null }
export interface Settings { apiUrl: string; webUrl: string; token: string }
export interface QueueItem { applicationId: string; title: string; company: string; formUrl: string }
export interface Progress { running: boolean; text: string }

/** Sites whose rules do not allow extensions like this one. */
const BLOCKED = ["linkedin.com", "indeed.com", "naukri.com", "wellfound.com", "foundit.in"];
export const isBlocked = (url: string) => { const { hostname } = new URL(url); return BLOCKED.some((domain) => hostname === domain || hostname.endsWith(`.${domain}`)); };
export const tabKey = (tabId: number) => `tab-${tabId}`;

export async function loadSettings(): Promise<Settings> {
  const stored = await chrome.storage.local.get(["apiUrl", "webUrl", "token"]) as Partial<Settings>;
  return { apiUrl: stored.apiUrl ?? "http://localhost:3000/api", webUrl: stored.webUrl ?? "http://localhost:3000", token: stored.token ?? "" };
}

export async function request(path: string, method = "GET", body?: unknown): Promise<Response> {
  const settings = await loadSettings();
  const response = await fetch(`${settings.apiUrl}${path}`, {
    method, credentials: "omit",
    headers: { authorization: `Bearer ${settings.token}`, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  }).catch(() => { throw new Error("Job Agent could not be reached. Check the address in Settings."); });
  if (response.status === 401) {
    await chrome.storage.local.remove("token");
    throw new Error("Open Job Agent and sign in again. The extension then reconnects by itself.");
  }
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "Something went wrong.");
  return response;
}

export async function inPage<A extends unknown[], R>(tabId: number, func: (...args: A) => R, ...args: A): Promise<Awaited<R>> {
  const [result] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
  return result?.result as Awaited<R>;
}

/** Puts the planned values and files on the page. Returns the labels that could not be filled in. */
export async function fillTab(tabId: number, review: Review) {
  const files: Record<string, FileData> = {};
  for (const field of review.plan.fields.filter((f) => f.type === "file" && f.value)) {
    const response = await request(`/applications/${review.applicationId}/form/files/${encodeURIComponent(field.id)}`);
    const name = decodeURIComponent(response.headers.get("content-disposition")?.match(/filename\*=UTF-8''(.+)$/)?.[1] ?? "document");
    let binary = "";
    for (const byte of new Uint8Array(await response.arrayBuffer())) binary += String.fromCharCode(byte);
    files[field.id] = { name, type: response.headers.get("content-type") ?? "", base64: btoa(binary) };
  }
  const values = review.plan.fields.map(({ id, label, type, value }) => ({ id, label, type, value }));
  return { values, failed: await inPage(tabId, fillPage, values, files) };
}
