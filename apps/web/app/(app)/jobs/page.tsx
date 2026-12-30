"use client";
import Link from "next/link";
import { useDeferredValue, useState, type FormEvent } from "react";
import { Places } from "@/components/places";
import { Avatar, Empty, Field, Notice, Page, Score, Tag } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { date, salary, siteOf, statusLabel, type Job } from "@/lib/types";

export default function Jobs() {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState("score");
  const [places, setPlaces] = useState<string[]>([]);
  const [remote, setRemote] = useState(false);
  const [minScore, setMinScore] = useState("");
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const query = new URLSearchParams({ q: useDeferredValue(q), sort, page: String(page), ...(remote ? { remote: "true" } : {}), ...(minScore ? { minScore } : {}), ...(places.length ? { location: places.join(",") } : {}) });
  const { data, error, reload } = useApi<{ total: number; items: Job[] }>(`/jobs?${query}`);
  const action = useAction();
  const filter = <T,>(set: (value: T) => void) => (value: T) => { set(value); setPage(1); };

  const addJob = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    void action.run("add", async () => { const { created } = await api<{ created: boolean }>("/jobs", "POST", Object.fromEntries(new FormData(form))); form.reset(); reload(); return created ? "Job added." : "You already have this job."; });
  };
  const importEmail = (file: File | undefined) => file && action.run("import", async () => {
    const body = new FormData(); body.append("file", file);
    const { found, added } = await api<{ found: number; added: number }>("/jobs/import-email", "POST", body); reload();
    return `Found ${found} job links and added ${added} new jobs.`;
  });

  return (
    <Page title="All jobs" description={data ? `${data.total} jobs` : undefined} actions={<button className="btn" aria-expanded={adding} onClick={() => setAdding(!adding)}>Add or import jobs</button>}>
      {adding && (
        <div className="grid gap-4 lg:grid-cols-2">
          <form onSubmit={addJob} className="card space-y-3"><h2 className="font-medium">Add a job</h2>
            <Field label="Job link"><input className="input" name="url" type="url" required /></Field>
            <div className="grid grid-cols-2 gap-3"><Field label="Title"><input className="input" name="title" required /></Field><Field label="Company"><input className="input" name="company" required /></Field></div>
            <Field label="Job description"><textarea className="input" name="description" rows={4} /></Field>
            <button className="btn" disabled={!!action.busy}>Add job</button></form>
          <div className="card space-y-3"><h2 className="font-medium">Import a job-alert email</h2>
            <p className="text-sm text-muted">Turn on job alerts at LinkedIn, Naukri, Indeed, Wellfound or Foundit. Save an alert email as an .eml file and choose it here. These sites do not allow automated searching.</p>
            <Field label="Email file (.eml)"><input className="input" type="file" accept=".eml,message/rfc822" onChange={(e) => { void importEmail(e.target.files?.[0]); e.target.value = ""; }} /></Field></div>
        </div>
      )}
      <Notice error={action.error || error} message={action.message} />
      <div className="flex flex-wrap items-center gap-3">
        <input className="input max-w-xs" type="search" aria-label="Search jobs" placeholder="Title or company" value={q} onChange={(e) => filter(setQ)(e.target.value)} />
        <div className="w-full max-w-sm"><Places label="Filter by place" value={places} onChange={filter(setPlaces)} /></div>
        <select className="input w-auto" aria-label="Sort by" value={sort} onChange={(e) => filter(setSort)(e.target.value)}><option value="score">Best match</option><option value="newest">Newest</option></select>
        <select className="input w-auto" aria-label="Minimum match" value={minScore} onChange={(e) => filter(setMinScore)(e.target.value)}><option value="">Any match</option><option value="50">50% or more</option><option value="70">70% or more</option></select>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={remote} onChange={(e) => filter(setRemote)(e.target.checked)} /> Remote only</label>
      </div>
      {data && !data.items.length && <Empty>No jobs match these filters.</Empty>}
      <ul className={data?.items.length ? "list" : ""}>{data?.items.map((job) => (
        <li key={job.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3.5"><Avatar name={job.company} />
          <Link href={`/jobs/${job.id}`} className="group min-w-0 flex-1 basis-52"><span className="font-medium group-hover:underline">{job.title}</span><span className="block text-sm text-muted">{[job.company, job.location, salary(job)].filter(Boolean).join(" · ")}</span>
            <span className="mt-2 flex flex-wrap gap-1.5"><Tag>{siteOf(job.source) ? `From ${siteOf(job.source)}` : statusLabel(job.platform)}</Tag>{job.remote && <Tag>Remote</Tag>}{job.postedAt && <Tag>Posted {date(job.postedAt)}</Tag>}</span></Link>
          <Score value={job.score} estimate={!job.analyzedAt} />
          <button className="btn" aria-label={`Dismiss ${job.title}`} onClick={() => void action.run("dismiss", async () => { await api(`/jobs/${job.id}/dismiss`, "POST"); reload(); })}>Not for me</button>
        </li>))}</ul>
      {data && data.total > 25 && <div className="flex items-center justify-center gap-3 text-sm"><button className="btn" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>Page {page} of {Math.ceil(data.total / 25)}<button className="btn" disabled={page * 25 >= data.total} onClick={() => setPage(page + 1)}>Next</button></div>}
    </Page>
  );
}
