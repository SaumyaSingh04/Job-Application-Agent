import { expect, test } from "vitest";
import { fetchPage, isPublicAddress, readCompanySite, robotsAllow, type FetchPage } from "../src/website.ts";

test.each(["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1", "64:ff9b::a00:1", "64:ff9b::7f00:1", "64:ff9b::a9fe:a9fe", "64:ff9b::1", "2002:a00:1::", "nonsense"])("%s is not public", (address) => expect(isPublicAddress(address)).toBe(false));
test.each(["8.8.8.8", "2606:4700::1111", "64:ff9b::d896:101"])("%s is public", (address) => expect(isPublicAddress(address)).toBe(true));

test.each(["http://acme.com", "https://127.0.0.1", "https://[::1]/", "https://acme.com:8443", "https://user@acme.com", "https://localhost"])("refuses %s", async (url) => {
  await expect(fetchPage(new URL(url))).rejects.toThrow();
});

test("follows robots.txt", () => {
  const robots = "User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow: /private\nAllow: /private/jobs\nDisallow: /*.pdf$ # files";
  expect(["/", "/private", "/private/jobs", "/a.pdf", "/a.pdfx"].map((p) => robotsAllow(robots, p))).toEqual([true, false, true, false, true]);
  expect(robotsAllow("", "/x")).toBe(true);
});

const site = (pages: Record<string, string | { to: string }>) => {
  const seen: string[] = [];
  const load: FetchPage = async (url) => {
    seen.push(url.href);
    const page = pages[url.hostname + url.pathname];
    return page === undefined ? { status: 404, body: "" } : typeof page === "string" ? { status: 200, body: page } : { status: 301, body: "", location: page.to };
  };
  return { seen, load };
};

test("reads contact pages of the company only, and respects robots.txt", async () => {
  const { seen, load } = site({
    "acme.com/robots.txt": "User-agent: *\nDisallow: /team",
    "acme.com/": { to: "https://www.acme.com/" },
    "www.acme.com/robots.txt": "User-agent: *\nDisallow: /team",
    "www.acme.com/": `<a href="/work-with-us">Jobs</a><a href="/team">Team</a><a href="https://other.com/careers">Careers</a><a href="/blog">Blog</a><script>"x@acme.com"</script><footer>hello@acme.com</footer>`,
    "www.acme.com/work-with-us": `<a href="mailto:careers@acme.com?subject=Hi">Mail us</a>`,
    "www.acme.com/team": "boss@acme.com",
    "www.acme.com/contact": { to: "https://evil.example/" },
  });
  expect(await readCompanySite("https://acme.com", load, 0)).toEqual([
    { email: "careers@acme.com", kind: "HIRING", source: "https://www.acme.com/work-with-us" }, { email: "hello@acme.com", kind: "GENERAL", source: "https://www.acme.com/" },
  ]);
  expect(seen.filter((u) => /other|evil|\/team$|blog/.test(u))).toEqual([]);
});

test("refuses job sites and unreachable sites", async () => {
  const { seen, load } = site({});
  await expect(readCompanySite("https://www.linkedin.com/company/acme", load, 0)).rejects.toThrow("own website");
  expect(seen).toEqual([]);
  await expect(readCompanySite("https://acme.com", load, 0)).rejects.toThrow("could not be read");
});
