"use client";
import { useState } from "react";
import { Avatar, Empty, Field, Notice, Score } from "@/components/ui";
import { api, useAction } from "@/lib/api";

interface Email { id: string; applicationId: string; recipient: string; subject: string; body: string; warnings: string[]; error: string; hasResume: boolean; hash: string; score: number | null; job: { id: string; title: string; company: string; location: string; url: string } }
export interface Emails { emails: Email[]; writing: number; from: string | null; sentToday: number; limit: number }
const path = (email: Email) => `/applications/${email.applicationId}/emails/${email.id}`;

/** Jobs whose advert asks for an application by email. One click sends all ticked ones, exactly as shown. */
export function EmailApply({ data, reload }: { data: Emails; reload: () => void }) {
  const { busy, error, message, run } = useAction();
  const [picked, setPicked] = useState<ReadonlyMap<string, boolean>>(new Map());
  /** Emails with changes that are not saved yet. They are not sent, because the user would not get what they typed. */
  const [editing, setEditing] = useState<ReadonlySet<string>>(new Set());
  const [progress, setProgress] = useState("");
  if (!data.emails.length && !data.writing && !message && !error) return <Empty>No emails to send now. When a good job asks for an application by email, it is written here for you.</Empty>;

  // An email that has something to check is not ticked for the user.
  const isPicked = (e: Email) => e.hasResume && !editing.has(e.id) && (picked.get(e.id) ?? (!e.warnings.length && !e.error));
  const selected = data.emails.filter(isPicked).slice(0, Math.max(0, data.limit - data.sentToday));
  const send = () => run("send", async () => {
    const failed: string[] = [];
    let sent = 0;
    for (const email of selected) {
      setProgress(`Sending ${sent + failed.length + 1} of ${selected.length}...`);
      await api(`${path(email)}/send`, "POST", { hash: email.hash }).then(() => { sent++; }, (e: Error) => { failed.push(`${email.job.company}: ${e.message}`); });
    }
    reload();
    if (failed.length) throw new Error(`Sent ${sent}. Not sent: ${failed.join(" ")}`);
    return `Sent ${sent} ${sent === 1 ? "application" : "applications"} with your resume. They are in My applications and in your Sent folder.`;
  });

  return (
    <section className="space-y-3">
      <div className="card flex flex-wrap items-center gap-x-5 gap-y-3 md:sticky md:top-3 md:z-10 md:shadow-lg">
        {data.from ? !!data.emails.length && <button className="btn btn-primary px-6 py-3 text-base" disabled={!selected.length || !!busy} onClick={() => void send()}>{busy ? progress : `Send ${selected.length} ${selected.length === 1 ? "email" : "emails"}`}</button>
          : <p className="text-sm">Sending is off. Set SMTP_URL and MAIL_FROM for the address you signed in with.</p>}
        <p className="min-w-0 flex-1 basis-72 text-sm text-muted">These companies ask for applications by email. Your uploaded resume is attached to each one. {data.sentToday} of {data.limit} sent in the last 24 hours.{!!data.writing && ` Writing ${data.writing} more...`}</p>
        <div className="w-full empty:hidden"><Notice error={error} message={message} /></div>
      </div>
      <ul className={data.emails.length ? "list" : ""}>{data.emails.map((email) => <Row key={`${email.id}${email.hash}`} email={email} checked={isPicked(email)} busy={!!busy} toggle={(on) => setPicked((old) => new Map(old).set(email.id, on))} edited={(on) => setEditing((old) => { const next = new Set(old); if (on) next.add(email.id); else next.delete(email.id); return next; })} reload={reload} />)}</ul>
    </section>
  );
}

function Row({ email, checked, busy: sending, toggle, edited, reload }: { email: Email; checked: boolean; busy: boolean; toggle: (on: boolean) => void; edited: (on: boolean) => void; reload: () => void }) {
  const { busy, error, run } = useAction();
  const [subject, setSubject] = useState(email.subject);
  const [body, setBody] = useState(email.body);
  const dirty = subject !== email.subject || body !== email.body;
  const change = (nextSubject: string, nextBody: string) => { setSubject(nextSubject); setBody(nextBody); edited(nextSubject !== email.subject || nextBody !== email.body); };
  const off = sending || !!busy;
  return (
    <li className="space-y-2 px-4 py-3.5">
      <label className="flex flex-wrap items-center gap-x-4 gap-y-2"><input type="checkbox" className="size-5" aria-label={`Email ${email.job.company}`} checked={checked} disabled={off || dirty || !email.hasResume} onChange={(e) => toggle(e.target.checked)} />
        <Avatar name={email.job.company} /><span className="min-w-0 flex-1 basis-52"><span className="font-medium">{email.job.title}</span><span className="block text-sm text-muted">{email.job.company} · {email.job.location} · to {email.recipient}</span></span>
        <Score value={email.score} /></label>
      {email.warnings.map((w) => <p key={w} className="text-sm text-warning">{w}</p>)}
      <Notice error={error || email.error} />
      <details className="text-sm"><summary className="cursor-pointer font-medium text-accent">Read or change the email</summary>
        <div className="mt-3 space-y-3">
          <Field label="Subject"><input className="input" maxLength={200} value={subject} onChange={(e) => change(e.target.value, body)} /></Field>
          <Field label="Email"><textarea className="input leading-6" rows={10} value={body} onChange={(e) => change(subject, e.target.value)} /></Field>
          <div className="flex flex-wrap gap-2">
            <button className="btn" disabled={off || !dirty} onClick={() => void run("save", async () => { await api(path(email), "PATCH", { subject, body }); edited(false); reload(); })}>Save changes</button>
            <button className="btn" disabled={off} onClick={() => void run("remove", async () => { await api(`/jobs/${email.job.id}/dismiss`, "POST"); reload(); })}>Remove</button>
            <a className="btn" href={email.job.url} target="_blank" rel="noreferrer">See the advert</a></div>
        </div></details>
    </li>
  );
}
