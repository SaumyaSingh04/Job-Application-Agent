import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { get } from "node:https";
import { BlockList, isIP } from "node:net";
import { domainOf, findContacts, mergeContacts, type Contact } from "@job-agent/core/outreach";
import { parse } from "node-html-parser";

export class WebsiteError extends Error {}
export interface FetchedPage { status: number; body: string; location?: string }
export type FetchPage = (url: URL) => Promise<FetchedPage>;

const USER_AGENT = "JobAgent/0.1 (reads a company's public contact pages for one user)";
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_PAGES = 6;
const USEFUL = /career|job|contact|about|team|hiring|join|people|recruit|work-with/i;
/** Their rules do not allow automated reading, or they host pages of other companies. */
const NOT_A_COMPANY_SITE = ["linkedin.com", "indeed.com", "naukri.com", "wellfound.com", "foundit.in", "glassdoor.com", "facebook.com", "instagram.com", "x.com", "twitter.com",
  "greenhouse.io", "lever.co", "ashbyhq.com", "adzuna.com", "adzuna.in", "google.com", "github.com"];

const internal = new BlockList();
for (const [address, prefix] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3]] as const) internal.addSubnet(address, prefix, "ipv4");

/** The address is typed by a user, so the server must not be led to machines on its own network. */
export function isPublicAddress(address: string): boolean {
  if (isIP(address) === 4) return !internal.check(address, "ipv4");
  // Networks with NAT64 wrap IPv4 addresses like this. The address inside decides.
  const wrapped = /^64:ff9b::(?:([0-9a-f]{1,4}):)?([0-9a-f]{1,4})$/i.exec(address);
  if (wrapped) {
    const [high, low] = [parseInt(wrapped[1] ?? "0", 16), parseInt(wrapped[2]!, 16)];
    return isPublicAddress([high >> 8, high & 255, low >> 8, low & 255].join("."));
  }
  // Only global unicast, without the ranges that carry an IPv4 address inside.
  return isIP(address) === 6 && /^[23]/.test(address) && !/^(2002|2001:0{0,4}:|2001:db8)/i.test(address);
}

/** Loads one page over https. The address that was checked is the one that is connected to. */
export const fetchPage: FetchPage = (url) => new Promise((resolve, reject) => {
  if (url.protocol !== "https:" || url.port || url.username || isIP(url.hostname.replace(/^\[|\]$/g, ""))) return reject(new WebsiteError("Use the company's https address."));
  const request = get(url, {
    headers: { "user-agent": USER_AGENT, accept: "text/html,text/plain" },
    signal: AbortSignal.timeout(15_000),
    lookup: (host, _options, done) => dnsLookup(host, { all: true }, (error, addresses: LookupAddress[]) => {
      if (error) return done(error, []);
      if (!addresses.length || !addresses.every((a) => isPublicAddress(a.address))) return done(new WebsiteError("This address is not a public website."), []);
      const wantsAll = (_options as { all?: boolean }).all;
      if (wantsAll) done(null, addresses); else done(null, addresses[0]!.address, addresses[0]!.family);
    }),
  }, (response) => {
    let body = "";
    let size = 0;
    response.setEncoding("utf8");
    response.on("data", (chunk: string) => { size += chunk.length; if (size > MAX_BYTES) { request.destroy(); resolve({ status: response.statusCode ?? 0, body }); } else body += chunk; });
    response.on("end", () => resolve({ status: response.statusCode ?? 0, body, location: response.headers.location }));
    response.on("error", reject);
  });
  request.on("error", (error) => reject(error instanceof WebsiteError ? error : new WebsiteError(`Could not open ${url.hostname}.`)));
});

/** Reads robots.txt rules for all programs. The longest matching rule wins, and Allow wins a tie. */
export function robotsAllow(robots: string, path: string): boolean {
  const rules: { allow: boolean; path: string }[] = [];
  let applies = false;
  let inAgents = false;
  for (const line of robots.split(/\r?\n/)) {
    const [, key = "", value = ""] = line.replace(/#.*/, "").match(/^\s*([\w-]+)\s*:\s*(.*?)\s*$/) ?? [];
    const name = key.toLowerCase();
    if (name === "user-agent") {
      if (!inAgents) applies = false;
      inAgents = true;
      if (value === "*" || /^jobagent/i.test(value)) applies = true;
    } else if (name) {
      inAgents = false;
      if (applies && value && (name === "allow" || name === "disallow")) rules.push({ allow: name === "allow", path: value });
    }
  }
  const hits = rules.filter((rule) => {
    const pattern = rule.path.replace(/[.+?^{}()|[\]\\]/g, "\\$&").replace(/\*+/g, ".*").replace(/\$(?!$)/g, "\\$");
    return new RegExp(`^${pattern}`).test(path);
  });
  hits.sort((a, b) => b.path.length - a.path.length || Number(b.allow) - Number(a.allow));
  return hits[0]?.allow ?? true;
}

/** Looks for addresses the company published on its home, careers, contact, about and team pages. */
export async function readCompanySite(website: string, load: FetchPage = fetchPage, delay = 500): Promise<Contact[]> {
  const start = new URL(website);
  const domain = domainOf(start.hostname);
  const inSite = (url: URL) => url.protocol === "https:" && !url.port && (domainOf(url.hostname) === domain || url.hostname.endsWith(`.${domain}`));
  if (!inSite(start)) throw new WebsiteError("Use the company's https address.");
  if (NOT_A_COMPANY_SITE.some((site) => domain === site || domain.endsWith(`.${site}`))) throw new WebsiteError("Enter the company's own website.");

  const robots = new Map<string, string>();
  const open = async (first: URL): Promise<{ url: URL; body: string } | null> => {
    let url = first;
    for (let hop = 0; hop < 4; hop++) {
      if (!robots.has(url.origin)) robots.set(url.origin, await load(new URL("/robots.txt", url)).then((r) => (r.status === 200 ? r.body : ""), () => ""));
      if (!robotsAllow(robots.get(url.origin)!, url.pathname + url.search)) return null;
      const page = await load(url);
      if (page.status >= 300 && page.status < 400 && page.location) {
        url = new URL(page.location, url);
        if (!inSite(url)) return null;
        continue;
      }
      return page.status === 200 ? { url, body: page.body } : null;
    }
    return null;
  };

  const contacts: Contact[] = [];
  const read = (page: { url: URL; body: string }) => {
    const root = parse(page.body);
    const links = root.querySelectorAll("a[href]");
    const mail = links.map((a) => a.getAttribute("href") ?? "").filter((href) => /^mailto:/i.test(href)).map((href) => { try { return decodeURIComponent(href.slice(7).split("?")[0]!); } catch { return ""; } });
    root.querySelectorAll("script, style, noscript").forEach((node) => node.remove());
    contacts.push(...findContacts(`${mail.join("\n")}\n${root.structuredText}`, page.url.href, domain));
    return links;
  };

  const home = await open(new URL("/", start));
  const queue = new Map<string, URL>();
  const add = (href: string, base: URL) => {
    if (!URL.canParse(href, base)) return;
    const url = new URL(href, base);
    url.hash = "";
    if (inSite(url) && url.pathname !== "/") queue.set(url.href, url);
  };
  if (start.pathname !== "/") add(start.href, start);
  if (home) for (const link of read(home)) if (USEFUL.test(`${link.getAttribute("href")} ${link.text}`)) add(link.getAttribute("href")!, home.url);
  for (const path of ["/contact", "/careers", "/about"]) add(path, home?.url ?? start);
  if (!home && !queue.size) throw new WebsiteError("The website could not be read.");

  let reached = home ? 1 : 0;
  for (const url of [...queue.values()].slice(0, MAX_PAGES)) {
    await new Promise((resolve) => setTimeout(resolve, delay));
    const page = await open(url).catch(() => null);
    if (page) { read(page); reached++; }
  }
  if (!reached) throw new WebsiteError("The website could not be read, or it does not allow programs to read it.");
  return mergeContacts(contacts);
}
