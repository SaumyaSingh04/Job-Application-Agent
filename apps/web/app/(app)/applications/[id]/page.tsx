"use client";
import { useRouter } from "next/navigation";
import { use, useState, type FormEvent } from "react";
import { Interview, Outreach, type InterviewPrep } from "@/components/application-extras";
import { Field, Notice, Page, Tag } from "@/components/ui";
import { ApiError, api, runAgent, useAction, useApi } from "@/lib/api";
import { date, STATUSES, statusLabel, type ApplicationDetail, type Doc, type FormReview, type PlannedField } from "@/lib/types";

export default function ApplicationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const path = `/applications/${id}`;
  const router = useRouter();
  const { data: a, error, reload } = useApi<ApplicationDetail>(path);
  const { busy, error: actionError, message, run } = useAction();
  if (!a) return <Page title="Application"><Notice error={error} /></Page>;
  const generate = (name: string, body?: unknown) => run(name, async () => { await runAgent(`${path}/${name}`, body); reload(); });
  const latest = (type: Doc["type"]) => a.documents.find((d) => d.type === type);
  const resume = latest("RESUME"), letter = latest("COVER_LETTER");
  const ask = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const questions = String(new FormData(form).get("questions")).split("\n").map((q) => q.trim()).filter(Boolean);
    void generate("questions", { questions }).then(() => form.reset());
  };

  return (
    <Page title={a.job.title} description={a.job.company} actions={<>
      <a className="btn" href={a.job.applyUrl ?? a.job.url} target="_blank" rel="noreferrer">Open job page</a>
      <select className="input w-auto" aria-label="Status" value={a.status} onChange={(e) => void run("status", async () => { await api(path, "PATCH", { status: e.target.value }); reload(); })}>{STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}</select></>}>
      <Notice error={actionError} message={message} />
      <div className="grid items-start gap-4 lg:grid-cols-[2fr_1fr]">
        <div className="space-y-4">
          <section className="card space-y-3"><div className="flex items-center justify-between"><h2 className="font-medium">Tailored resume</h2><button className="btn" disabled={!!busy} onClick={() => void generate("resume")}>{busy === "resume" ? "Writing..." : resume ? "Write again" : "Tailor my resume"}</button></div>
            {resume && <><div className="flex flex-wrap gap-1.5"><Tag>Version {resume.version}</Tag>{resume.report?.after != null && <Tag>Job keywords covered: {resume.report.before}% before, {resume.report.after}% now</Tag>}</div>
              <p className="text-sm leading-6">{resume.content.summary}</p>
              {resume.content.experience.map((e, i) => <div key={i} className="text-sm"><p className="font-medium">{e.title}, {e.employer}</p><ul className="mt-1 list-disc space-y-1 pl-5 text-muted">{e.bullets.map((b) => <li key={b}>{b}</li>)}</ul></div>)}
              {!!resume.report?.missing.length && <p className="text-sm text-muted">The job also asks for: {resume.report.missing.join(", ")}. Add these to your profile only if you have them.</p>}
              <Warnings items={resume.report?.warnings} /><a className="btn" href={`/api${path}/documents/${resume.id}/docx`}>Download DOCX</a></>}</section>
          <section className="card space-y-3"><div className="flex items-center justify-between"><h2 className="font-medium">Cover letter</h2><button className="btn" disabled={!!busy} onClick={() => void generate("cover-letter")}>{busy === "cover-letter" ? "Writing..." : letter ? "Write again" : "Write a cover letter"}</button></div>
            {letter && <form key={letter.id} className="space-y-3" onSubmit={(e) => { e.preventDefault(); const paragraphs = String(new FormData(e.currentTarget).get("text")).split(/\n{2,}/).map((p) => p.trim()).filter(Boolean); void run("save", async () => { await api(`${path}/documents/${letter.id}`, "PUT", { paragraphs }); reload(); return "Cover letter saved."; }); }}>
              <textarea className="input leading-6" name="text" rows={14} aria-label="Cover letter" defaultValue={letter.content.paragraphs.join("\n\n")} /><Warnings items={letter.content.warnings} />
              <div className="flex gap-2"><button className="btn" disabled={!!busy}>Save changes</button><a className="btn" href={`/api${path}/documents/${letter.id}/docx`}>Download DOCX</a></div></form>}</section>
          <section className="card space-y-3"><h2 className="font-medium">Application questions</h2>
            {a.answers.map((q) => <form key={`${q.id}${q.answer}`} className="space-y-2" onSubmit={(e) => { e.preventDefault(); const answer = new FormData(e.currentTarget).get("answer"); void run("answer", async () => { await api(`${path}/answers/${q.id}`, "PUT", { answer }); reload(); }); }}>
              <Field label={q.question}><textarea className="input" name="answer" rows={q.answer.length > 120 ? 5 : 2} defaultValue={q.answer} placeholder={q.needsUser ? "Only you can answer this" : ""} /></Field><button className="btn" disabled={!!busy}>Save answer</button></form>)}
            <form onSubmit={ask} className="space-y-3"><Field label="Paste questions from the form, one per line"><textarea className="input" name="questions" rows={3} required /></Field><button className="btn" disabled={!!busy}>{busy === "questions" ? "Drafting..." : "Draft answers"}</button></form></section>
          <Review path={path} />
          <Outreach path={path} jobUrl={a.job.url} />
          <Interview path={path} prep={latest("INTERVIEW_PREP")?.content as unknown as InterviewPrep | undefined} reload={reload} />
        </div>
        <aside className="space-y-4">
          <form className="card space-y-3" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); void run("notes", async () => { await api(path, "PATCH", { notes: f.get("notes"), followUpAt: f.get("followUpAt") || null }); reload(); return "Saved."; }); }}>
            <Field label="Notes"><textarea className="input" name="notes" rows={5} defaultValue={a.notes} /></Field><Field label="Remind me to follow up on"><input className="input" type="date" name="followUpAt" defaultValue={a.followUpAt?.slice(0, 10)} /></Field><button className="btn" disabled={!!busy}>Save</button></form>
          <section className="card"><h2 className="mb-3 font-medium">History</h2><ol className="space-y-2 text-sm">{a.events.map((e) => <li key={e.id} className="flex justify-between"><span>{statusLabel(e.toStatus)}{e.note && <span className="block text-muted">{e.note}</span>}</span><span className="text-muted">{date(e.createdAt)}</span></li>)}</ol></section>
          <button className="btn btn-danger" onClick={() => { if (confirm("Delete this application and its documents?")) void run("delete", async () => { await api(path, "DELETE"); router.push("/applications"); }); }}>Delete application</button>
        </aside>
      </div>
    </Page>
  );
}

const Warnings = ({ items }: { items?: string[] }) => items?.length ? <ul className="space-y-1 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">{items.map((w) => <li key={w}>{w}</li>)}</ul> : null;

/** Review and approval of the exact values the extension will submit. */
function Review({ path }: { path: string }) {
  const { data, error, reload } = useApi<FormReview>(`${path}/form`);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const { busy, error: actionError, message, run } = useAction();
  if (!data) return <section className="card space-y-2"><h2 className="font-medium">Review and submit</h2><p className="text-sm text-muted">{error.startsWith("No form") ? "Open the application form in Chrome, then choose Read this form in the Job Agent extension. The filled form appears here for your approval." : error}</p><button className="btn" onClick={reload}>Check again</button></section>;
  const dirty = Object.keys(edits).length > 0;
  return (
    <section className="card space-y-4"><div><h2 className="font-medium">Review and submit</h2><p className="mt-1 break-all text-sm text-muted">{data.plan.url}</p></div>
      {data.plan.fields.map((f) => <Field key={f.id} label={`${f.label || f.id}${f.required ? " (required)" : ""}`}><Input field={f} value={edits[f.id] ?? f.value} onChange={(value) => setEdits({ ...edits, [f.id]: value })} /></Field>)}
      {data.missing.length > 0 && <p className="text-sm text-warning">Still needed: {data.missing.join(", ")}</p>}
      {data.plan.captcha && <p className="text-sm text-muted">This site uses a CAPTCHA. The extension fills in the form and you press submit on the page.</p>}
      <Notice error={actionError} message={message} />
      {data.approvedUntil && !dirty && <p className="text-sm text-good">Approved until {new Date(data.approvedUntil).toLocaleTimeString()}. Go back to the form and choose Submit in the extension.</p>}
      <div className="flex flex-wrap gap-2">
        <button className="btn" disabled={!!busy || !dirty} onClick={() => void run("save", async () => { await api(`${path}/form`, "PATCH", { values: edits }); setEdits({}); reload(); return "Changes saved."; })}>Save changes</button>
        {!data.plan.captcha && (!data.approvedUntil || dirty) && <button className="btn btn-primary" disabled={!!busy || dirty || data.missing.length > 0} onClick={() => void run("approve", async () => {
          try { await api(`${path}/approve`, "POST", { planHash: data.planHash }); } catch (e) { if (e instanceof ApiError && e.status === 409) reload(); throw e; }
          reload();
        })}>Approve this submission</button>}
        <button className="btn" onClick={() => { setEdits({}); reload(); }}>Reload</button></div>
    </section>
  );
}

function Input({ field, value, onChange }: { field: PlannedField; value: string; onChange: (value: string) => void }) {
  const common = { className: "input", value, onChange: (e: { target: { value: string } }) => onChange(e.target.value) };
  if (field.type === "checkbox") return <input type="checkbox" checked={value === "true"} onChange={(e) => onChange(e.target.checked ? "true" : "")} />;
  if (field.type === "file") return <span className="block text-sm">{value ? (value.startsWith("resume:") ? "Your primary resume" : "Document written for this application") : "No file attached"}</span>;
  if (field.options) return <select {...common}><option value="">Not answered</option>{field.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>;
  if (field.type === "textarea") return <textarea {...common} rows={4} />;
  return <input {...common} type={field.type === "date" ? "date" : "text"} />;
}
