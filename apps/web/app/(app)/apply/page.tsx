"use client";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { Places } from "@/components/places";
import { Empty, Field, Notice, Page, Score, Tag } from "@/components/ui";
import { EmailApply } from "@/components/email-apply";
import { startExtension, useExtension } from "@/lib/extension";
import { api, useAction, useApi, type Run } from "@/lib/api";
import { siteOf, type Doc, type JobDetail } from "@/lib/types";

type ItemStatus = "PREPARING" | "READY" | "QUEUED" | "WORKING" | "SUBMITTED" | "NEEDS_USER";
interface Item {
  applicationId: string; applied: boolean; alreadyApplied: boolean; status: ItemStatus; detail: string; fingerprint: string; formUrl: string | null;
  job: { id: string; title: string; company: string; location: string; url: string; source: string; closed: boolean };
  score: number | null; breakdown: JobDetail["breakdown"]; resume: Doc | null; letter: Doc | null; answers: { question: string; answer: string }[];
}
interface Profile { fullName: string; phone: string; location: string; links: Record<string, string>; noticePeriodDays: number | null; expectedSalary: string; currentSalary: string; relocate: string; heardFrom: string; extraFacts: string; gender: string; citizenship: string; workCountries: string[] }
interface Hunt {
  hunt: { role: string; location: string; country: string; count: number; daily: boolean; tailor: boolean } | null; run: Run | null;
  resume: { id: string; fileName: string } | null; email: string; profile: Profile; boards: number; usedToday: number; dailyLimit: number; items: Item[];
}

const COUNTRIES = [["in", "India"], ["us", "United States"], ["gb", "United Kingdom"], ["ca", "Canada"], ["au", "Australia"], ["de", "Germany"], ["fr", "France"], ["nl", "Netherlands"], ["sg", "Singapore"], ["at", "Austria"], ["be", "Belgium"], ["br", "Brazil"], ["ch", "Switzerland"], ["es", "Spain"], ["it", "Italy"], ["mx", "Mexico"], ["nz", "New Zealand"], ["pl", "Poland"], ["za", "South Africa"]] as const;
const STATUS: Record<ItemStatus, string> = { PREPARING: "Preparing", READY: "Ready", QUEUED: "In line", WORKING: "Filling in", SUBMITTED: "Applied", NEEDS_USER: "Needs you" };
/** Weaker matches, and jobs asking for more than about three times the user's experience, are listed but not ticked. */
const suits = (item: Item) => (item.score ?? 0) >= 40 && (item.breakdown?.parts.experience ?? 100) >= 30;
const active = (run: Run | null) => run?.status === "QUEUED" || run?.status === "RUNNING";
const selectable = (item: Item) => !!item.formUrl && !item.applied && !item.alreadyApplied && !item.job.closed && (item.status === "READY" || item.status === "NEEDS_USER");

export default function Apply() {
  const { data, error, reload } = useApi<Hunt>("/hunt");
  const { busy, error: actionError, message, run } = useAction();
  const extension = useExtension();
  const [picked, setPicked] = useState<ReadonlyMap<string, boolean>>(new Map());
  const working = !!data && (active(data.run) || data.items.some((i) => ["PREPARING", "QUEUED", "WORKING", "NEEDS_USER"].includes(i.status) && !i.applied));
  useEffect(() => { if (!working) return; const timer = setInterval(reload, 4000); return () => clearInterval(timer); }, [working, reload]);

  if (!data) return <Page title="Apply"><Notice error={error} /></Page>;
  const items = data.items.filter((i) => i.formUrl);
  const elsewhere = data.items.filter((i) => !i.formUrl && !i.applied);
  const isPicked = (i: Item) => selectable(i) && (picked.get(i.applicationId) ?? (i.status === "READY" && suits(i)));
  const left = data.dailyLimit - data.usedToday;
  const selected = items.filter(isPicked).slice(0, Math.min(40, left));
  const open = items.filter(selectable);
  const setAll = (on: boolean) => setPicked(new Map(open.map((i) => [i.applicationId, on])));
  const count = (...statuses: ItemStatus[]) => items.filter((i) => !i.applied && statuses.includes(i.status)).length;
  const applied = items.filter((i) => i.applied).length;
  const ready = data.profile.fullName && data.profile.phone && data.resume;
  const begin = async () => { await startExtension(); reload(); return "Started. Forms open in new tabs. When a tab asks for a CAPTCHA or an answer, finish it and press its Submit button. The next one then opens."; };
  const apply = () => run("apply", async () => {
    await api("/hunt/approve", "POST", { items: selected.map(({ applicationId, fingerprint }) => ({ applicationId, fingerprint })) });
    setPicked(new Map()); reload();
    return begin();
  });

  return (
    <Page title="Apply" description="Find jobs, then apply to all of them with one click.">
      <Notice error={error} />
      {extension.state === "missing" && <Connect />}
      <Search data={data} reload={reload} />
      {!ready && <p className="text-sm text-warning">{data.resume ? "Add your name and phone number under Your details before you apply." : "Upload your resume to begin."}</p>}
      <EmailApply searching={active(data.run)} />
      <section className="space-y-3" aria-labelledby="jobs">
        <h2 id="jobs" className="sr-only">Jobs</h2>
        {!items.length && <Empty>{active(data.run) ? "Searching. Jobs will appear here in about a minute." : "Your jobs will appear here."}</Empty>}
        {!!items.length && (
          <div className="card space-y-3 md:sticky md:top-3 md:z-10 md:shadow-2xl">
            <div className="flex flex-wrap items-center gap-4">
              <button className="btn btn-primary px-6 py-3 text-base" disabled={!selected.length || !!busy || !ready || extension.state !== "connected"} onClick={() => void apply()}>{busy === "apply" ? "Starting..." : `Apply to ${selected.length} ${selected.length === 1 ? "job" : "jobs"}`}</button>
              {!!count("QUEUED") && !busy && <button className="btn" disabled={extension.state !== "connected"} onClick={() => void run("resume", begin)}>Continue with {count("QUEUED")} in line</button>}
              <button className="btn" onClick={() => setAll(true)}>Tick all</button><button className="btn" onClick={() => setAll(false)}>Untick all</button>
            </div>
            <p role="status" className="text-sm text-muted">{[applied && `${applied} applied`, count("QUEUED", "WORKING") && `${count("QUEUED", "WORKING")} in line`, count("NEEDS_USER") && `${count("NEEDS_USER")} waiting for you`, `${data.usedToday} of ${data.dailyLimit} used today`].filter(Boolean).join(" · ")}</p>
            <Notice error={actionError} message={message} />
            {extension.state === "missing" && <p role="status" className="text-sm">The button works once the Chrome extension is added. The steps are at the top of this page.</p>}
            <p className="text-sm text-muted">This sends your details and resume to each ticked company, and answers their questions with AI from your profile and resume. {extension.state === "connected" && <button type="button" className="underline" onClick={() => void run("connect", async () => { await extension.connect(); return "Extension reconnected to this account."; })}>Reconnect extension</button>}</p>
          </div>
        )}
        <ul className="space-y-2">{items.map((item) => <Row key={item.applicationId} item={item} checked={isPicked(item)} toggle={(id, on) => setPicked((old) => new Map(old).set(id, on))} reload={reload} />)}</ul>
        {!!elsewhere.length && <details className="card"><summary className="cursor-pointer text-sm text-muted">{elsewhere.length} jobs that can only be applied to on another site</summary><ul className="mt-3 space-y-2">{elsewhere.map((item) => <Row key={item.applicationId} item={item} checked={false} toggle={() => {}} reload={reload} />)}</ul></details>}
      </section>
      <Details data={data} reload={reload} />
    </Page>
  );
}

function Search({ data, reload }: { data: Hunt; reload: () => void }) {
  const { busy, error, run } = useAction();
  const { hunt, resume } = data;
  const [places, setPlaces] = useState(() => (hunt?.location ?? "").split(",").map((p) => p.trim()).filter(Boolean));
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
    void run("go", async () => { await api("/hunt", "POST", { role: f.get("role"), location: places.join(", "), country: f.get("country"), count: Number(f.get("count")), daily: f.has("daily"), tailor: f.has("tailor") }); reload(); });
  };
  return (
    <form onSubmit={go} className="card grid gap-4 md:grid-cols-[1fr_1fr_auto] md:items-end">
      <Field label="Job"><input className="input" name="role" required minLength={2} maxLength={100} placeholder="Backend developer" defaultValue={hunt?.role} /></Field>
      <div><span className="label">Where</span><Places label="Add a place" value={places} onChange={setPlaces} /></div>
      <button className="btn btn-primary" disabled={!resume || !!busy || searching}>{searching ? "Searching..." : "Find jobs"}</button>
      <div className="space-y-3 md:col-span-3">
        <Notice error={error || (data.run?.status === "FAILED" ? data.run.error ?? "The search failed." : "")} />
        {result && <p role="status" className="text-sm text-muted">Found {result.found} jobs. Added {result.prepared} that can be applied to with one click.{!!result.elsewhere && <> {result.elsewhere} others are on sites that need their own application: <Link className="underline" href="/jobs">see all jobs</Link>.</>} {result.note}{!result.found && " Try a broader job title or more places."}</p>}
        <details open={!resume}><summary className="cursor-pointer text-sm text-muted">Resume and options{resume && `: ${resume.fileName}`}</summary>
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

function Details({ data, reload }: { data: Hunt; reload: () => void }) {
  const { busy, error, message, run } = useAction();
  const p = data.profile;
  // Decided once, so that saving does not close the section over its own message.
  const [startsOpen] = useState(!p.fullName || !p.phone);
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    const text = (k: string) => String(f.get(k) ?? "").trim();
    const links = { ...p.links, linkedin: text("linkedin"), github: text("github"), portfolio: text("portfolio") };
    void run("save", async () => {
      await api("/profile", "PATCH", { fullName: text("fullName"), phone: text("phone"), location: text("location"), links: Object.fromEntries(Object.entries(links).filter(([, v]) => v)), noticePeriodDays: text("noticePeriodDays") ? Number(text("noticePeriodDays")) : null, expectedSalary: text("expectedSalary"), currentSalary: text("currentSalary"), relocate: text("relocate"), heardFrom: text("heardFrom"), extraFacts: text("extraFacts"), gender: text("gender"), citizenship: text("citizenship"), workCountries: text("workCountries").split(",").map((s) => s.trim()).filter(Boolean) });
      reload();
      return "Saved. These are used on every form.";
    });
  };
  const input = (name: string, label: string, value: string | number | null | undefined, type = "text") => <Field label={label}><input className="input" name={name} type={type} defaultValue={value ?? ""} /></Field>;
  return (
    <details className="card" open={startsOpen}>
      <summary className="cursor-pointer font-medium">Your details, used on every form</summary>
      <form onSubmit={save} className="mt-4 grid gap-4 md:grid-cols-3">
        {input("fullName", "Full name", p.fullName)}{input("phone", "Phone", p.phone, "tel")}{input("location", "City and country", p.location)}
        {input("linkedin", "LinkedIn", p.links.linkedin, "url")}{input("github", "GitHub", p.links.github, "url")}{input("portfolio", "Portfolio website", p.links.portfolio, "url")}{input("noticePeriodDays", "Notice period in days", p.noticePeriodDays, "number")}{input("expectedSalary", "Expected salary", p.expectedSalary)}
        {input("currentSalary", "Current salary", p.currentSalary)}
        <Field label="Willing to relocate"><select className="input" name="relocate" defaultValue={p.relocate}><option value="">Ask me each time</option><option>Yes</option><option>No</option></select></Field>
        {input("heardFrom", "How you usually hear about jobs", p.heardFrom)}
        <Field label="Gender, for forms that ask"><select className="input" name="gender" defaultValue={p.gender}><option value="">Ask me each time</option>{["Female", "Male", "Non-binary", "Prefer not to say"].map((g) => <option key={g}>{g}</option>)}</select></Field>
        {input("citizenship", "Citizen of (country)", p.citizenship)}
        <div className="md:col-span-3"><Field label="Other facts for company questions, for example the tools you use"><textarea className="input" name="extraFacts" rows={3} maxLength={2000} defaultValue={p.extraFacts} /></Field></div>
        <div className="md:col-span-3">{input("workCountries", "Countries where you can work without visa sponsorship, separated by commas", p.workCountries.join(", "))}</div>
        <div className="space-y-3 md:col-span-3"><p className="text-sm text-muted">Email: {data.email}. Leave a box empty to be asked about it on the form.</p><Notice error={error} message={message} /><button className="btn" disabled={!!busy}>Save details</button></div>
      </form>
    </details>
  );
}

function Row({ item, checked, toggle, reload }: { item: Item; checked: boolean; toggle: (id: string, on: boolean) => void; reload: () => void }) {
  const { busy, error, run } = useAction();
  const { job, resume, letter } = item;
  const mark = () => run("applied", async () => { await api(`/applications/${item.applicationId}`, "PATCH", { status: "APPLIED" }); reload(); });
  const remove = () => run("remove", async () => { await api(`/hunt/items/${item.applicationId}`, "DELETE"); reload(); });
  return (
    <li className="card space-y-2 py-3">
      <div className="flex flex-wrap items-start gap-4">
        <input type="checkbox" className="mt-1 size-5" aria-label={`Select ${job.title} at ${job.company}`} checked={checked} disabled={!selectable(item)} onChange={(e) => toggle(item.applicationId, e.target.checked)} />
        <div className="min-w-0 flex-1"><p className="font-medium">{job.title}</p><p className="text-sm text-muted">{[job.company, job.location, siteOf(job.source) && `From ${siteOf(job.source)}`].filter(Boolean).join(" · ")}</p></div>
        <Score value={item.score} estimate={item.breakdown?.basis === "ESTIMATE"} />
        <Tag>{item.applied ? "Applied" : job.closed ? "Closed" : STATUS[item.status]}</Tag>
      </div>
      {!item.applied && item.detail && <p className="text-sm">{item.detail}</p>}
      {item.alreadyApplied && <p className="text-sm text-warning">You already applied to this job through another advert.</p>}
      {!item.formUrl && !item.applied && <p className="text-sm text-muted">This site needs its own application, so apply there yourself.</p>}
      {item.status !== "PREPARING" && <details className="text-sm"><summary className="cursor-pointer text-muted">Details</summary>
        <div className="mt-3 grid gap-5 md:grid-cols-2">
          <div className="space-y-2"><h3 className="font-medium">Resume</h3>
            {resume ? <><p>{resume.content.summary}</p><p className="text-muted">{resume.content.skills.join(", ")}</p>
              {resume.content.experience.map((e, i) => <div key={i}><p>{e.title}, {e.employer}</p><ul className="list-disc pl-5 text-muted">{e.bullets.map((b, n) => <li key={n}>{b}</li>)}</ul></div>)}
              {!!resume.report?.missing.length && <p className="text-muted">Asked for by the job but not in your resume: {resume.report.missing.join(", ")}</p>}
              <a className="underline" href={`/api/applications/${item.applicationId}/documents/${resume.id}/docx`}>Download the exact file</a></> : <p>Your uploaded resume, unchanged.</p>}</div>
          <div className="space-y-2"><h3 className="font-medium">Cover letter</h3>
            {letter ? <>{letter.content.paragraphs.map((p, i) => <p key={i}>{p}</p>)}{letter.content.warnings?.map((w) => <p key={w} className="text-warning">{w}</p>)}<a className="underline" href={`/api/applications/${item.applicationId}/documents/${letter.id}/docx`}>Download the exact file</a></> : <p>None. A form that requires one will be left for you.</p>}
            {item.answers.map((a) => <p key={a.question}><span className="text-muted">{a.question}</span><br />{a.answer}</p>)}</div>
        </div>
      <Notice error={error} />
      <div className="mt-4 flex flex-wrap gap-2"><a className="btn" href={item.formUrl ?? job.url} target="_blank" rel="noreferrer">Open the job</a><Link className="btn" href={`/applications/${item.applicationId}`}>Email the company or prepare for an interview</Link>
        {!item.applied && <button className="btn" disabled={!!busy} onClick={() => void mark()}>I have applied</button>}
        {!["WORKING", "SUBMITTED"].includes(item.status) && <button className="btn" disabled={!!busy} onClick={() => void remove()}>Remove</button>}</div>
      </details>}
    </li>
  );
}

function Connect() {
  return (
    <section className="card space-y-2 border-axis text-sm"><h2 className="text-base font-medium">One-time setup: add the Chrome extension</h2>
      <p className="text-muted">It fills in the application forms for you in Chrome.</p>
      <ol className="list-decimal space-y-1 pl-5"><li>Open a new tab, type <b>chrome://extensions</b> and turn on <b>Developer mode</b> at the top right.</li><li>Press <b>Load unpacked</b> and choose the folder <b>job agent\apps\extension\dist</b>. If it is already listed, press its reload button.</li><li>Come back and reload this page. It connects by itself.</li></ol></section>
  );
}
