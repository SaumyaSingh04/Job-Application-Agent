import { expect, test } from "vitest";
import { parseAlertEmail, parseJobLink } from "../src/alert-email.ts";
import { htmlToText } from "../src/sources.ts";

test.each([
  ["https://www.linkedin.com/comm/jobs/view/4012345678/?trackingId=x", "https://www.linkedin.com/jobs/view/4012345678/"],
  ["https://in.linkedin.com/jobs/view/data-engineer-at-acme-4012345678", "https://www.linkedin.com/jobs/view/4012345678/"],
  ["https://in.indeed.com/rc/clk?jk=0123456789abcdef&from=ja", "https://in.indeed.com/viewjob?jk=0123456789abcdef"],
  ["https://www.naukri.com/job-listings-dev-acme-pune-3-to-5-years-010126500001?src=jobalert", "https://www.naukri.com/job-listings-dev-acme-pune-3-to-5-years-010126500001"],
  ["https://wellfound.com/jobs/3012345-backend-engineer?utm=1", "https://wellfound.com/jobs/3012345-backend-engineer"],
  ["https://www.foundit.in/job/developer-acme-pune-31234567?x=1", "https://www.foundit.in/job/developer-acme-pune-31234567"],
])("normalizes %s", (raw, url) => expect(parseJobLink(raw)?.url).toBe(url));

test.each([
  "https://evil-linkedin.com/jobs/view/1", "https://linkedin.com.evil.com/jobs/view/1", "javascript:alert(1)",
  "https://www.linkedin.com/jobs/search", "https://www.indeed.com/viewjob?jk=%3Cscript%3E", "not a url",
])("ignores %s", (raw) => expect(parseJobLink(raw)).toBeNull());

const email = (type: string, body: string) => Buffer.from(`From: a@example.com\r\nSubject: Jobs\r\nMIME-Version: 1.0\r\nContent-Type: ${type}; charset=utf-8\r\n\r\n${body}`);

test("merges repeated links and prefers the title over button text", async () => {
  const link = (text: string) => `<a href="https://www.linkedin.com/comm/jobs/view/42?t=${text.length}">${text}</a>`;
  const html = `${link("View job")}${link("<table><tr><td>Data &amp; ML Engineer</td></tr><tr><td>Acme</td></tr></table>")}${link("Apply")}<a href="https://www.linkedin.com/help">Help</a>`;
  expect(await parseAlertEmail(email("text/html", html))).toEqual([
    { platform: "LINKEDIN", url: "https://www.linkedin.com/jobs/view/42/", title: "Data & ML Engineer" },
  ]);
});

test("reads plain-text alerts", async () => {
  const text = "Backend Engineer\r\nhttps://www.linkedin.com/jobs/view/43\r\n";
  expect(await parseAlertEmail(email("text/plain", text))).toMatchObject([{ title: "Backend Engineer" }]);
});

test("survives deeply nested HTML", async () => {
  const depth = 20_000;
  const html = `${"<div>".repeat(depth)}<a href="https://www.linkedin.com/jobs/view/44">SRE</a>${"</div>".repeat(depth)}`;
  const started = Date.now();
  await parseAlertEmail(email("text/html", html)).catch((e: unknown) => expect(e).toBeInstanceOf(Error));
  expect(htmlToText(html)).toBe("SRE");
  expect(Date.now() - started).toBeLessThan(5_000);
});
