import { simpleParser } from "mailparser";
import { parse, type HTMLElement } from "node-html-parser";

export type AlertPlatform = "LINKEDIN" | "NAUKRI" | "INDEED" | "WELLFOUND" | "FOUNDIT";

export interface AlertJob {
  platform: AlertPlatform;
  url: string;
  title: string;
}

/**
 * Turns a link to one job into a platform and a stable URL. Links are only parsed, never
 * opened: these platforms do not allow automated access.
 */
export function parseJobLink(raw: string): { platform: AlertPlatform; url: string } | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const on = (domain: string) => url.hostname === domain || url.hostname.endsWith(`.${domain}`);
  const path = url.pathname;

  if (on("linkedin.com")) {
    const id = path.match(/^\/(?:comm\/)?jobs\/view\/(?:[^/]*-)?(\d+)\/?$/)?.[1] ?? digits(url.searchParams.get("currentJobId"));
    return id ? { platform: "LINKEDIN", url: `https://www.linkedin.com/jobs/view/${id}/` } : null;
  }
  if (on("indeed.com")) {
    const key = url.searchParams.get("jk") ?? url.searchParams.get("vjk");
    if (!key || !/^[a-f0-9]{8,32}$/i.test(key)) return null;
    // Country sites such as in.indeed.com keep separate listings.
    const host = /^[a-z]{2}\.indeed\.com$/.test(url.hostname) ? url.hostname : "www.indeed.com";
    return { platform: "INDEED", url: `https://${host}/viewjob?jk=${key.toLowerCase()}` };
  }
  if (on("naukri.com")) {
    return /^\/job-listings-[^/]+$/.test(path) ? { platform: "NAUKRI", url: `https://www.naukri.com${path}` } : null;
  }
  if (on("wellfound.com")) {
    const slug = path.match(/^\/jobs\/(\d+[^/]*)\/?$/)?.[1];
    return slug ? { platform: "WELLFOUND", url: `https://wellfound.com/jobs/${slug}` } : null;
  }
  if (on("foundit.in")) {
    return /^\/(?:seeker\/)?job\/[^/]+\/?$/.test(path) ? { platform: "FOUNDIT", url: `https://www.foundit.in${path.replace(/\/$/, "")}` } : null;
  }
  return null;
}

const digits = (value: string | null) => (value && /^\d+$/.test(value) ? value : undefined);

/** Link text that labels a button rather than naming a job. */
const BUTTON = /^(?:view|see|apply|easy apply|quick apply|save|open|show|details|learn more|read more|click here|new|promoted)\b.{0,20}$/i;

export async function parseAlertEmail(source: Buffer): Promise<AlertJob[]> {
  const mail = await simpleParser(source, { skipImageLinks: true, skipHtmlToText: true, skipTextToHtml: true });
  const jobs = new Map<string, AlertJob>();
  const add = (href: string, text: string) => {
    const link = parseJobLink(href);
    if (!link) return;
    const title = clean(text);
    const usable = title.length >= 3 && !BUTTON.test(title) && !/^https?:/i.test(title);
    // The same job is often linked from its logo, its title and a button.
    const known = jobs.get(link.url);
    if (!known) jobs.set(link.url, { ...link, title: usable ? title : "" });
    else if (!known.title && usable) known.title = title;
  };

  if (mail.html) {
    for (const anchor of parse(mail.html).querySelectorAll("a[href]")) add(anchor.getAttribute("href") ?? "", firstLine(anchor));
  } else {
    let previous = "";
    for (const line of (mail.text ?? "").split(/\r?\n/)) {
      const href = line.match(/https?:\/\/[^\s<>"]+/)?.[0];
      if (href) add(href, line.replace(href, "").replace(/[<>():-]+\s*$/, "").trim() || previous);
      else if (line.trim()) previous = line;
    }
  }
  return [...jobs.values()];
}

function firstLine(node: HTMLElement): string {
  return node.structuredText.split("\n").map(clean).find(Boolean) ?? "";
}

const clean = (text: string) => text.replace(/[\u200b-\u200f\u2060\ufeff\u00ad\u034f]/g, "").replace(/\s+/g, " ").trim().slice(0, 300);
