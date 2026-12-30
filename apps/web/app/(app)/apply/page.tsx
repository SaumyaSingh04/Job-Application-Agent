"use client";
import Link from "next/link";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Places } from "@/components/places";
import { Avatar, Empty, Field, Notice, Page, Score, Tabs, Tag, type Tone } from "@/components/ui";
import { EmailApply, type Emails } from "@/components/email-apply";
import { startExtension, useExtension } from "@/lib/extension";
import { api, useAction, useApi, type Run } from "@/lib/api";
import { siteOf, type Doc, type JobDetail } from "@/lib/types";

type ItemStatus = "PREPARING" | "READY" | "QUEUED" | "WORKING" | "SUBMITTED" | "NEEDS_USER";
interface Item {
  applicationId: string; applied: boolean; alreadyApplied: boolean; status: ItemStatus; detail: string; fingerprint: string; formUrl: string | null;
  job: { id: string; title: string; company: string; location: string; url: string; source: string; closed: boolean };
  score: number | null; breakdown: JobDetail["breakdown"]; resume: Doc | null; letter: Doc | null; answers: { question: string; answer: string }[];
}
interface Profile { fullName: string; phone: string; location: string; noticePeriodDays: number | null }
interface Hunt {
  hunt: { role: string; location: string; country: string; count: number; daily: boolean; tailor: boolean } | null; run: Run | null;
  resume: { id: string; fileName: string } | null; email: string; profile: Profile; boards: number; usedToday: number; dailyLimit: number; items: Item[];
}

const COUNTRIES = [["in", "India"], ["us", "United States"], ["gb", "United Kingdom"], ["ca", "Canada"], ["au", "Australia"], ["de", "Germany"], ["fr", "France"], ["nl", "Netherlands"], ["sg", "Singapore"], ["at", "Austria"], ["be", "Belgium"], ["br", "Brazil"], ["ch", "Switzerland"], ["es", "Spain"], ["it", "Italy"], ["mx", "Mexico"], ["nz", "New Zealand"], ["pl", "Poland"], ["za", "South Africa"]] as const;
const STATUS: Record<ItemStatus, string> = { PREPARING: "Preparing", READY: "Ready", QUEUED: "In line", WORKING: "Filling in", SUBMITTED: "Applied", NEEDS_USER: "Needs you" };
const TONE: Record<ItemStatus, Tone> = { PREPARING: "busy", READY: "plain", QUEUED: "busy", WORKING: "busy", SUBMITTED: "good", NEEDS_USER: "warning" };
/** How many jobs one click can apply to. */
const PER_CLICK = 40;
type Tab = "ready" | "you" | "email" | "applied" | "elsewhere";
/** Weaker matches, and jobs asking for more than about three times the user's experience, are listed but not ticked. */
const suits = (item: Item) => (item.score ?? 0) >= 40 && (item.breakdown?.parts.experience ?? 100) >= 30;
const active = (run: Run | null) => run?.status === "QUEUED" || run?.status === "RUNNING";
const selectable = (item: Item) => !!item.formUrl && !item.applied && !item.alreadyApplied && !item.job.closed && (item.status === "READY" || item.status === "NEEDS_USER");

export default function Apply() {
  const { data, error, reload } = useApi<Hunt>("/hunt");
  const { data: mail, error: mailError, reload: reloadMail } = useApi<Emails>("/hunt/emails");
  const { busy, error: actionError, message, run } = useAction();
  const extension = useExtension();
  const [picked, setPicked] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [tab, setTab] = useState<Tab>("ready");
  const working = !!data && (active(data.run) || data.items.some((i) => ["PREPARING", "QUEUED", "WORKING", "NEEDS_USER"].includes(i.status) && !i.applied));
  const mailing = !!mail?.writing || (!!data && active(data.run));
  useEffect(() => { if (!working) return; const timer = setInterval(reload, 4000); return () => clearInterval(timer); }, [working, reload]);
  useEffect(() => { if (!mailing) return; const timer = setInterval(reloadMail, 4000); return () => clearInterval(timer); }, [mailing, reloadMail]);

  if (!data) return <Page title="Apply"><Notice error={error} /></Page>;
  const groups: Record<Exclude<Tab, "email">, Item[]> = { ready: [], you: [], applied: [], elsewhere: [] };
  for (const item of data.items) if (item.applied || !item.job.closed) groups[item.applied ? "applied" : !item.formUrl ? "elsewhere" : item.status === "NEEDS_USER" ? "you" : "ready"].push(item);
  // Jobs being applied to come first, so that progress is in view.
  groups.ready.sort((a, b) => Number(b.status !== "READY") - Number(a.status !== "READY"));
  const open = groups.ready.filter(selectable);
  const limit = Math.max(0, Math.min(PER_CLICK, data.dailyLimit - data.usedToday));
  // What the user ticked goes before what was ticked for them. Only these are shown as ticked, so the list and the button agree.
  const selected = [...open.filter((i) => picked.get(i.applicationId)), ...open.filter((i) => !picked.has(i.applicationId) && suits(i))].slice(0, limit);
  const chosen = new Set(selected.map((i) => i.applicationId));
  const setAll = (on: boolean) => setPicked(new Map(open.map((i) => [i.applicationId, on])));
  const queued = groups.ready.filter((i) => i.status === "QUEUED").length;
  const ready = data.profile.fullName && data.profile.phone && data.resume;
  const canStart = !busy && !!ready && extension.state === "connected";
  const begin = async () => { await startExtension(); reload(); return "Started. Keep Chrome open and carry on with your work. You get a notification when a form needs you."; };
  const apply = (items: Item[]) => run("apply", async () => {
    await api("/hunt/approve", "POST", { items: items.map(({ applicationId, fingerprint }) => ({ applicationId, fingerprint })) });
    setPicked(new Map()); reload();
    return begin();
  });
  const rows = (items: Item[], action?: (item: Item) => ReactNode) => <ul className="list">{items.map((item) => <Row key={item.applicationId} item={item} reload={reload}>{action?.(item)}</Row>)}</ul>;

  return (
    <Page title="Apply" description="Find jobs, then apply to all of them with one click.">
      <Notice error={error} />
      {extension.state === "missing" && <Connect />}
      <Search data={data} reload={reload} />
      <FirstDetails data={data} reload={reload} />
      <section className="space-y-4" aria-label="Jobs">
        <Tabs label="Jobs" value={tab} onChange={setTab} tabs={[
          { id: "ready", label: "To apply", count: groups.ready.length }, { id: "you", label: "Needs you", count: groups.you.length, alert: true },
          { id: "email", label: "By email", count: mail?.emails.length ?? 0 }, { id: "applied", label: "Applied", count: groups.applied.length },
          ...(groups.elsewhere.length ? [{ id: "elsewhere" as const, label: "Other sites", count: groups.elsewhere.length }] : []),
        ]} />
        {tab !== "email" && <Notice error={actionError} message={message} />}

        {tab === "ready" && (groups.ready.length ? <>
          <div className="card flex flex-wrap items-center gap-x-5 gap-y-3 md:sticky md:top-3 md:z-10 md:shadow-lg">
            <button className="btn btn-primary px-6 py-3 text-base" disabled={!selected.length || !canStart} onClick={() => void apply(selected)}>{busy === "apply" ? "Starting..." : `Apply to ${selected.length} ${selected.length === 1 ? "job" : "jobs"}`}</button>
            {!!queued && !busy && <button className="btn" disabled={!canStart} onClick={() => void run("resume", begin)}>Continue with {queued} in line</button>}
            <span className="flex gap-2"><button className="btn" onClick={() => setAll(true)}>Tick all</button><button className="btn" onClick={() => setAll(false)}>Untick all</button></span>
            <p role="status" className="ml-auto text-sm text-muted">{data.usedToday} of {data.dailyLimit} used today{open.length > limit && ` · up to ${limit} per click`}</p>
            <p className="w-full text-sm text-muted">{!ready ? <span className="text-warning">{data.resume ? "Add your name and phone number first." : "Upload your resume first."}</span> : extension.state === "missing" ? <span className="text-warning">Add the Chrome extension first. The steps are at the top of this page.</span>
              : <>Your details and resume go to each ticked company. AI answers their questions from your profile. {extension.state === "connected" && <button type="button" className="cursor-pointer underline" onClick={() => void run("connect", async () => { await extension.connect(); return "Extension reconnected to this account."; })}>Reconnect extension</button>}</>}</p>
          </div>
          <ul className="list">{groups.ready.map((item) => <Row key={item.applicationId} item={item} reload={reload}
            tick={{ checked: chosen.has(item.applicationId), full: selected.length >= limit, set: (on) => setPicked((old) => new Map(old).set(item.applicationId, on)) }} />)}</ul>
        </> : <Empty>{active(data.run) ? "Searching. Jobs will appear here in about a minute." : "No jobs are waiting. Press Find jobs to look for more."}</Empty>)}

        {tab === "you" && (groups.you.length ? <><p className="text-sm text-muted">These forms are filled in and wait in your Chrome tabs. If the tab is closed, press Fill in again.</p>
          {rows(groups.you, (item) => <button className="btn" disabled={!canStart || !selectable(item)} onClick={() => void apply([item])}>Fill in again</button>)}</> : <Empty>Nothing needs you now.</Empty>)}
        {tab === "email" && (mail ? <EmailApply data={mail} reload={reloadMail} /> : <Notice error={mailError} />)}
        {tab === "applied" && (groups.applied.length ? rows(groups.applied) : <Empty>Jobs you applied to will appear here.</Empty>)}
        {tab === "elsewhere" && <><p className="text-sm text-muted">These sites need their own application, so apply there yourself.</p>{rows(groups.elsewhere, (item) => <a className="btn" href={item.job.url} target="_blank" rel="noreferrer">Open the job</a>)}</>}
      </section>
    </Page>
  );
}

function Search({ data, reload }: { data: Hunt; reload: () => void }) {
  const { busy, error, run } = useAction();
  const { hunt, resume } = data;
  const [places, setPlaces] = useState(() => (hunt?.location ?? "").split(",").map((p) => p.trim()).filter(Boolean));
  const [editing, setEditing] = useState(false);
  const searching = active(data.run);
  const result = data.run?.status === "SUCCEEDED" ? data.run.output as { found: number; prepared: number; elsewhere?: number; note: string } : null;
  const upload = (file: File | undefined) => file && run("upload", async () => {
    const body = new FormData(); body.append("file", file);
    const saved = await api<{ id: string; isPrimary: boolean }>("/resumes", "POST", body);
    if (!saved.isPrimary) await api(`/resumes/${saved.id}/primary`, "POST");
    reload();
  });
  const go = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    void run("go", async () => { await api("/hunt", "POST", { role: f.get("role"), location: places.join(", "), country: f.get("country"), count: Number(f.get("count")), daily: f.has("daily"), tailor: f.has("tailor") }); setEditing(false); reload(); });
  };
  const status = <>
    <Notice error={error || (data.run?.status === "FAILED" ? data.run.error ?? "The search failed." : "")} />
    {result && <p role="status" className="text-sm text-muted">Found {result.found} jobs and added {result.prepared} new ones.{!!result.elsewhere && <> {result.elsewhere} more are on sites that need their own application: <Link className="underline" href="/jobs">see all jobs</Link>.</>} {result.note}{!result.found && " Try a broader job title or more places."}</p>}</>;
  if (hunt && resume && !editing) return (
    <section className="card space-y-3" aria-label="Your search">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-64"><p className="font-medium">{hunt.role}</p><p className="text-sm text-muted">{[hunt.location || "Anywhere", hunt.daily && "new jobs every morning at 7", resume.fileName].filter(Boolean).join(" · ")}</p></div>
        <div className="flex gap-2"><button className="btn" onClick={() => setEditing(true)}>Change</button>
          <button className="btn btn-primary" disabled={!!busy || searching} onClick={() => void run("go", async () => { const { role, location, country, count, daily, tailor } = hunt; await api("/hunt", "POST", { role, location, country, count, daily, tailor }); reload(); })}>{searching ? "Searching..." : "Find jobs"}</button></div>
      </div>
      {status}
    </section>
  );
  return (
    <form onSubmit={go} className="card grid gap-4 md:grid-cols-[1fr_1fr_auto] md:items-end">
      <Field label="Job"><input className="input" name="role" required minLength={2} maxLength={100} placeholder="Backend developer" defaultValue={hunt?.role} /></Field>
      <div><span className="label">Where</span><Places label="Add a place" value={places} onChange={setPlaces} /></div>
      <button className="btn btn-primary" disabled={!resume || !!busy || searching}>{searching ? "Searching..." : "Find jobs"}</button>
      <div className="space-y-3 md:col-span-3">
        {status}
        <details open={!resume || editing}><summary className="cursor-pointer text-sm font-medium text-accent">Resume and options{resume && `: ${resume.fileName}`}</summary>
          <div className="mt-4 grid gap-4 md:grid-cols-3">
            <div className="md:col-span-3"><Field label={resume ? "Replace your resume" : "Upload your resume (PDF or DOCX, up to 5 MB)"}><input className="input" type="file" accept=".pdf,.docx" disabled={!!busy} onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} /></Field></div>
            <Field label="Jobs to add each time"><select className="input" name="count" defaultValue={hunt?.count ?? 40}>{[...new Set([5, 10, 20, 30, 40, hunt?.count ?? 40])].sort((a, b) => a - b).map((n) => <option key={n}>{n}</option>)}</select></Field>
            <Field label="Country you work from"><select className="input" name="country" defaultValue={hunt?.country ?? "in"}>{COUNTRIES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}</select></Field>
            <div className="space-y-2 text-sm md:col-span-3"><label className="flex items-center gap-2"><input type="checkbox" name="tailor" defaultChecked={hunt?.tailor} /> Write a separate resume and cover letter for each job with AI. Slower, and may use OpenRouter credit.</label>
              <label className="flex items-center gap-2"><input type="checkbox" name="daily" defaultChecked={hunt?.daily ?? true} /> Find new jobs every morning at 7 and tell me when they are ready to review</label></div>
          </div></details>
      </div>
    </form>
  );
}

/** Asks a new user for what every form needs. Everything else is on the Profile page. */
function FirstDetails({ data, reload }: { data: Hunt; reload: () => void }) {
  const { busy, error, message, run } = useAction();
  const p = data.profile;
  // Decided once, so that saving does not remove the section with its own message.
  const [needed] = useState(!p.fullName || !p.phone);
  if (!needed) return null;
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    const text = (k: string) => String(f.get(k) ?? "").trim();
    void run("save", async () => {
      await api("/profile", "PATCH", { fullName: text("fullName"), phone: text("phone"), location: text("location"), noticePeriodDays: text("noticePeriodDays") ? Number(text("noticePeriodDays")) : null });
      reload();
      return "Saved. These are used on every form.";
    });
  };
  const input = (name: string, label: string, value: string | number | null, type = "text") => <Field label={label}><input className="input" name={name} type={type} defaultValue={value ?? ""} /></Field>;
  return (
    <form onSubmit={save} className="card grid gap-4 md:grid-cols-2">
      <div className="md:col-span-2"><h2 className="text-lg font-semibold">Your details</h2><p className="text-sm text-muted">Every form asks for these. Add more on your <Link className="underline" href="/profile">profile</Link>, so that fewer forms need you.</p></div>
      {input("fullName", "Full name", p.fullName)}{input("phone", "Phone", p.phone, "tel")}{input("location", "City and country", p.location)}{input("noticePeriodDays", "Notice period in days", p.noticePeriodDays, "number")}
      <div className="space-y-3 md:col-span-2"><Notice error={error} message={message} /><button className="btn btn-primary" disabled={!!busy}>Save details</button></div>
    </form>
  );
}

interface Tick { checked: boolean; full: boolean; set: (on: boolean) => void }
function Row({ item, tick, reload, children }: { item: Item; tick?: Tick; reload: () => void; children?: ReactNode }) {
  const { busy, error, run } = useAction();
  const [open, setOpen] = useState(false);
  const { job, resume, letter } = item;
  const mark = () => run("applied", async () => { await api(`/applications/${item.applicationId}`, "PATCH", { status: "APPLIED" }); reload(); });
  const remove = () => run("remove", async () => { await api(`/hunt/items/${item.applicationId}`, "DELETE"); reload(); });
  const state = item.applied ? "Applied" : job.closed ? "Closed" : item.status === "READY" || item.status === "NEEDS_USER" ? "" : STATUS[item.status];
  return (
    <li className="px-4 py-3.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {tick && <input type="checkbox" className="size-5" aria-label={`Select ${job.title} at ${job.company}`} checked={tick.checked} disabled={!selectable(item) || (tick.full && !tick.checked)} onChange={(e) => tick.set(e.target.checked)} />}
        <Avatar name={job.company} />
        <div className="min-w-0 flex-1 basis-52"><p className="font-medium">{job.title}</p><p className="text-sm text-muted">{[job.company, job.location, siteOf(job.source) && `From ${siteOf(job.source)}`].filter(Boolean).join(" · ")}</p></div>
        {state && <Tag tone={item.applied ? "good" : job.closed ? "plain" : TONE[item.status]}>{state}</Tag>}
        <Score value={item.score} estimate={item.breakdown?.basis === "ESTIMATE"} />
        {children}
        <button className="btn border-transparent bg-transparent text-muted" aria-expanded={open} aria-label={`Details of ${job.title} at ${job.company}`} onClick={() => setOpen(!open)}>{open ? "Close" : "Details"}</button>
      </div>
      {!item.applied && item.detail && <p className="mt-2 text-sm">{item.detail}</p>}
      {item.alreadyApplied && <p className="mt-2 text-sm text-warning">You already applied to this job through another advert.</p>}
      {open && <div className="mt-4 space-y-4 border-t border-line pt-4 text-sm">
        <div className="grid gap-5 md:grid-cols-2">
          <div className="space-y-2"><h3 className="font-semibold">Resume</h3>
            {resume ? <><p>{resume.content.summary}</p><p className="text-muted">{resume.content.skills.join(", ")}</p>
              {resume.content.experience.map((e, i) => <div key={i}><p>{e.title}, {e.employer}</p><ul className="list-disc pl-5 text-muted">{e.bullets.map((b, n) => <li key={n}>{b}</li>)}</ul></div>)}
              {!!resume.report?.missing.length && <p className="text-muted">Asked for by the job but not in your resume: {resume.report.missing.join(", ")}</p>}
              <a className="underline" href={`/api/applications/${item.applicationId}/documents/${resume.id}/docx`}>Download the exact file</a></> : <p>Your uploaded resume, unchanged.</p>}</div>
          <div className="space-y-2"><h3 className="font-semibold">Cover letter and answers</h3>
            {letter ? <>{letter.content.paragraphs.map((p, i) => <p key={i}>{p}</p>)}{letter.content.warnings?.map((w) => <p key={w} className="text-warning">{w}</p>)}<a className="underline" href={`/api/applications/${item.applicationId}/documents/${letter.id}/docx`}>Download the exact file</a></> : <p>No cover letter. A form that requires one waits for you.</p>}
            {item.answers.map((a) => <p key={a.question}><span className="text-muted">{a.question}</span><br />{a.answer}</p>)}</div>
        </div>
        <Notice error={error} />
        <div className="flex flex-wrap gap-2"><a className="btn" href={item.formUrl ?? job.url} target="_blank" rel="noreferrer">Open the job</a>
          {!item.applied && <button className="btn" disabled={!!busy} onClick={() => void mark()}>I have applied</button>}
          <Link className="btn" href={`/applications/${item.applicationId}`}>Interview preparation and more</Link>
          {!["PREPARING", "WORKING", "SUBMITTED"].includes(item.status) && <button className="btn btn-danger" disabled={!!busy} onClick={() => void remove()}>Remove</button>}</div>
      </div>}
    </li>
  );
}

function Connect() {
  return (
    <section className="card space-y-2 border-warning/50 text-sm"><h2 className="text-base font-medium">One-time setup: add the Chrome extension</h2>
      <p className="text-muted">It fills in the application forms for you in Chrome.</p>
      <ol className="list-decimal space-y-1 pl-5"><li>Open a new tab, type <b>chrome://extensions</b> and turn on <b>Developer mode</b> at the top right.</li><li>Press <b>Load unpacked</b> and choose the folder <b>job agent\apps\extension\dist</b>. If it is already listed, press its reload button.</li><li>Come back and reload this page. It connects by itself.</li></ol></section>
  );
}
