"use client";
import { useState, type FormEvent } from "react";
import { Field, Notice, Tag } from "@/components/ui";
import { api, ApiError, runAgent, useAction, useApi } from "@/lib/api";
import { date } from "@/lib/types";

export interface InterviewPrep { questions: { question: string; why: string; points: string[] }[]; topics: { topic: string; reason: string }[]; toAsk: string[] }

export function Interview({ path, prep, reload }: { path: string; prep: InterviewPrep | undefined; reload: () => void }) {
  const { busy, error, run } = useAction();
  return (
    <section className="card space-y-3"><div className="flex items-center justify-between"><h2 className="font-medium">Interview preparation</h2>
      <button className="btn" disabled={!!busy} onClick={() => void run("interview", async () => { await runAgent(`${path}/interview`); reload(); })}>{busy ? "Preparing..." : prep ? "Prepare again" : "Prepare me"}</button></div>
      <Notice error={error} />
      {prep && <div className="space-y-4 text-sm">
        <div><h3 className="mb-2 font-medium">Likely questions</h3><ol className="space-y-2">{prep.questions.map((q) => <li key={q.question}><details><summary className="cursor-pointer">{q.question}</summary><p className="mt-1 text-muted">{q.why}</p>
          {q.points.length ? <ul className="mt-1 list-disc space-y-1 pl-5">{q.points.map((p) => <li key={p}>{p}</li>)}</ul> : <p className="mt-1">Your resume says nothing about this. Prepare an honest answer.</p>}</details></li>)}</ol></div>
        <div><h3 className="mb-2 font-medium">What to revise</h3><ul className="space-y-1">{prep.topics.map((t) => <li key={t.topic}>{t.topic}<span className="block text-muted">{t.reason}</span></li>)}</ul></div>
        <div><h3 className="mb-2 font-medium">Questions you can ask</h3><ul className="list-disc space-y-1 pl-5">{prep.toAsk.map((q) => <li key={q}>{q}</li>)}</ul></div></div>}
    </section>
  );
}

interface Email { id: string; recipient: string; subject: string; body: string; warnings: string[]; status: "DRAFT" | "SENDING" | "SENT" | "FAILED"; error: string; sentAt: string | null; hash: string }
interface OutreachData { searched: boolean; contacts: { email: string; kind: "HIRING" | "PERSON" | "GENERAL"; source: string }[]; emails: Email[]; from: string | null; hasResume: boolean; sentToday: number; limit: number }
const KIND = { HIRING: "Hiring", PERSON: "Person", GENERAL: "General" };

export function Outreach({ path, jobUrl }: { path: string; jobUrl: string }) {
  const { data, error: loadError, reload } = useApi<OutreachData>(`${path}/outreach`);
  const { busy, error, message, run } = useAction();
  if (!data) return <section className="card"><h2 className="font-medium">Email the company</h2><Notice error={loadError} /></section>;
  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const typed = String(new FormData(event.currentTarget).get("website")).trim();
    void run("search", async () => {
      const { output } = await runAgent(`${path}/contacts`, { website: /^https?:\/\//.test(typed) ? typed.replace(/^http:/, "https:") : `https://${typed}` });
      reload();
      return output?.found ? (output.note ? String(output.note) : undefined) : "No suitable address is published on this site.";
    });
  };
  return (
    <section className="card space-y-4"><div><h2 className="font-medium">Email the company</h2><p className="mt-1 text-sm text-muted">Uses only addresses that the company published in this advert or on its own website. You read and approve each email. {data.sentToday} of {data.limit} sent in the last 24 hours.</p></div>
      <form onSubmit={search} className="flex flex-wrap items-end gap-2"><div className="min-w-56 flex-1"><Field label="Company website"><input className="input" name="website" required placeholder="company.com" /></Field></div><button className="btn" disabled={!!busy}>{busy === "search" ? "Reading the site..." : "Find addresses"}</button></form>
      <Notice error={error} message={message} />
      {data.searched && !data.contacts.length && <p className="text-sm text-muted">No address found so far.</p>}
      <ul className="space-y-2 text-sm">{data.contacts.map((c) => <li key={c.email} className="flex flex-wrap items-center gap-2"><span className="font-medium">{c.email}</span><Tag>{KIND[c.kind]}</Tag><a className="text-muted underline" href={c.source} target="_blank" rel="noreferrer">{c.source === jobUrl ? "In the advert" : "Found here"}</a>
        <span className="ml-auto flex gap-2">{!data.emails.some((e) => e.recipient === c.email) && <button className="btn" disabled={!!busy} onClick={() => void run(c.email, async () => { await runAgent(`${path}/emails`, { recipient: c.email }); reload(); })}>{busy === c.email ? "Writing..." : "Write an email"}</button>}
          <button className="btn" disabled={!!busy} onClick={() => { if (confirm(`Never write to ${c.email} again?`)) void run("block", async () => { await api(`${path}/block`, "POST", { recipient: c.email }); reload(); }); }}>Never write here</button></span></li>)}</ul>
      {data.emails.map((email) => <Draft key={`${email.id}${email.hash}${email.status}`} email={email} path={path} from={data.from} hasResume={data.hasResume} reload={reload} />)}
    </section>
  );
}

function Draft({ email, path, from, hasResume, reload }: { email: Email; path: string; from: string | null; hasResume: boolean; reload: () => void }) {
  const { busy, error, message, run } = useAction();
  const [subject, setSubject] = useState(email.subject);
  const [body, setBody] = useState(email.body);
  const base = `${path}/emails/${email.id}`;
  const dirty = subject !== email.subject || body !== email.body;
  if (email.status === "SENT") return <p className="rounded-lg border border-line p-3 text-sm">Sent to {email.recipient} on {date(email.sentAt)}: {email.subject}</p>;
  const mark = <button className="btn" disabled={!!busy} onClick={() => void run("sent", async () => { await api(`${base}/sent`, "POST", {}); reload(); })}>I have sent it</button>;
  if (email.status === "SENDING") return <div className="space-y-2 rounded-lg border border-line p-3 text-sm"><p>The email to {email.recipient} is being sent. If this does not change, check your Sent folder.</p>{mark}</div>;
  return (
    <div className="space-y-3 rounded-lg border border-line p-4"><p className="text-sm">To: <span className="font-medium">{email.recipient}</span></p>
      <Field label="Subject"><input className="input" maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>
      <Field label="Email"><textarea className="input leading-6" rows={14} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
      {email.warnings.map((w) => <p key={w} className="text-sm text-warning">{w}</p>)}
      <Notice error={error || email.error} message={message} />
      <div className="flex flex-wrap gap-2">
        <button className="btn" disabled={!!busy || !dirty} onClick={() => void run("save", async () => { await api(base, "PATCH", { subject, body }); reload(); })}>Save changes</button>
        {from ? <button className="btn btn-primary" disabled={!!busy || dirty} onClick={() => void run("send", async () => {
          try { await api(`${base}/send`, "POST", { hash: email.hash }); } catch (e) { if (e instanceof ApiError && e.status === 409) reload(); throw e; }
          reload();
        })}>{busy === "send" ? "Sending..." : `Approve and send from ${from}`}</button>
          : <a className="btn btn-primary" aria-disabled={dirty} href={dirty ? undefined : `mailto:${encodeURIComponent(email.recipient)}?subject=${encodeURIComponent(email.subject)}&body=${encodeURIComponent(email.body)}`}>Open in my email program</a>}
        {!from && mark}
      </div>
      <p className="text-sm text-muted">{from ? (hasResume ? "Your resume for this job is attached." : "No resume is attached.") : "Attach your resume yourself before sending. To send from here, set SMTP_URL and MAIL_FROM as described in the README."}</p></div>
  );
}
