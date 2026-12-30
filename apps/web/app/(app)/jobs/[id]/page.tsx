"use client";
import { useRouter } from "next/navigation";
import { use, type FormEvent } from "react";
import { Field, Notice, Page, Score, Tag } from "@/components/ui";
import { api, runAgent, useAction, useApi } from "@/lib/api";
import { salary, statusLabel, type JobDetail, siteOf } from "@/lib/types";

export default function JobPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { data: job, error, reload } = useApi<JobDetail>(`/jobs/${id}`);
  const { busy, error: actionError, run } = useAction();
  if (!job) return <Page title="Job"><Notice error={error} /></Page>;
  const own = job.source === "MANUAL" || job.source === "EMAIL_ALERT";
  const save = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); const body = Object.fromEntries(new FormData(event.currentTarget)); void run("save", async () => { await api(`/jobs/${id}`, "PATCH", body); reload(); }); };

  return (
    <Page title={job.title} description={[job.company, job.location, salary(job)].filter(Boolean).join(" · ")} actions={<>
      <a className="btn" href={job.applyUrl ?? job.url} target="_blank" rel="noreferrer">Open job page</a>
      <button className="btn" disabled={!!busy} onClick={() => void run("analyze", async () => { await runAgent(`/jobs/${id}/analyze`); reload(); })}>{busy === "analyze" ? "Analyzing..." : "Analyze with AI"}</button>
      <button className="btn btn-primary" disabled={!!busy} onClick={() => void run("apply", async () => { const a = await api<{ id: string }>("/applications", "POST", { jobId: id }); router.push(`/applications/${a.id}`); })}>Start application</button></>}>
      <Notice error={actionError} />
      <div className="grid items-start gap-4 lg:grid-cols-[2fr_1fr]">
        <div className="space-y-4">
          {job.analysis && <section className="card space-y-3"><h2 className="font-medium">Summary</h2><p className="text-sm leading-6">{job.analysis.summary}</p><ul className="list-disc space-y-1 pl-5 text-sm text-muted">{job.analysis.responsibilities.map((r) => <li key={r}>{r}</li>)}</ul></section>}
          {own && !job.description ? <form onSubmit={save} className="card space-y-3"><h2 className="font-medium">Complete this job</h2><p className="text-sm text-muted">Paste the description from the job page to get a match score and tailored documents.</p>
            <Field label="Title"><input className="input" name="title" defaultValue={job.title} required /></Field><Field label="Company"><input className="input" name="company" defaultValue={job.company} required /></Field>
            <Field label="Description"><textarea className="input" name="description" rows={10} required /></Field><button className="btn btn-primary" disabled={!!busy}>Save</button></form>
            : <section className="card"><h2 className="mb-3 font-medium">Description</h2><p className="whitespace-pre-wrap text-sm leading-6 text-ink/90">{job.description || "No description."}</p></section>}
        </div>
        <aside className="card space-y-4"><h2 className="font-medium">Match</h2><Score value={job.score} estimate={job.breakdown?.basis === "ESTIMATE"} />
          {job.breakdown && <><dl className="space-y-1.5 text-sm">{Object.entries(job.breakdown.parts).map(([name, value]) => <div key={name} className="flex justify-between"><dt className="text-muted">{statusLabel(name.toUpperCase())}</dt><dd className="tabular-nums">{value}%</dd></div>)}</dl>
            {([["You have", job.breakdown.matchedSkills], ["Not found in your resume", job.breakdown.missingSkills]] as const).map(([title, skills]) => skills.length > 0 && <div key={title}><h3 className="mb-2 text-sm text-muted">{title}</h3><div className="flex flex-wrap gap-1.5">{skills.map((s) => <Tag key={s}>{s}</Tag>)}</div></div>)}</>}
        </aside>
      </div>
    </Page>
  );
}
