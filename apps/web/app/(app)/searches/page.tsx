"use client";
import { useState, type FormEvent } from "react";
import { Empty, Field, Notice, Page, Tag } from "@/components/ui";
import { api, runAgent, useAction, useApi } from "@/lib/api";
import { date, statusLabel, type SavedSearch } from "@/lib/types";

const COUNTRIES = { in: "India", us: "United States", gb: "United Kingdom", ca: "Canada", au: "Australia", sg: "Singapore", de: "Germany", fr: "France", nl: "Netherlands", nz: "New Zealand", za: "South Africa" };

export default function Searches() {
  const { data, error, reload } = useApi<SavedSearch[]>("/searches");
  const [source, setSource] = useState("GREENHOUSE");
  const { busy, error: actionError, message, run } = useAction();
  const create = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    void run("create", async () => { await api("/searches", "POST", Object.fromEntries(new FormData(form))); form.reset(); setSource("GREENHOUSE"); reload(); return "Search saved. It runs automatically every six hours."; });
  };
  return (
    <Page title="Searches" description="Find new jobs from company career pages and Adzuna.">
      <form onSubmit={create} className="card grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        <Field label="Name"><input className="input" name="name" required maxLength={100} /></Field>
        <Field label="Source"><select className="input" name="source" value={source} onChange={(e) => setSource(e.target.value)}><option value="GREENHOUSE">Greenhouse career page</option><option value="LEVER">Lever career page</option><option value="ASHBY">Ashby career page</option><option value="ADZUNA">Adzuna (many companies)</option></select></Field>
        {source === "ADZUNA" ? <Field label="Country"><select className="input" name="country">{Object.entries(COUNTRIES).map(([code, name]) => <option key={code} value={code}>{name}</option>)}</select></Field>
          : <Field label="Board name, such as stripe"><input className="input" name="board" required /></Field>}
        <Field label="Job titles, separated by commas"><input className="input" name="keywords" required={source === "ADZUNA"} placeholder="backend engineer, data engineer" /></Field>
        <Field label="Location"><input className="input" name="location" /></Field>
        <div className="flex items-end"><button className="btn btn-primary" disabled={!!busy}>Save search</button></div>
      </form>
      <Notice error={actionError || error} message={message} />
      {data && !data.length && <Empty>No searches yet.</Empty>}
      <ul className={data?.length ? "list" : ""}>{data?.map((s) => (
        <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
          <div><span className="font-medium">{s.name}</span><span className="mt-1.5 flex flex-wrap gap-1.5"><Tag>{statusLabel(s.source)}{s.board && `: ${s.board}`}{s.country && `: ${s.country.toUpperCase()}`}</Tag>{s.keywords && <Tag>{s.keywords}</Tag>}{s.location && <Tag>{s.location}</Tag>}<Tag>{s.lastRunAt ? `Last run ${date(s.lastRunAt)}` : "Not run yet"}</Tag></span></div>
          <div className="flex gap-2"><button className="btn" disabled={!!busy} onClick={() => void run(s.id, async () => { const { output } = await runAgent(`/searches/${s.id}/run`); reload(); return `Found ${output?.found} matching jobs, ${output?.added} of them new.`; })}>{busy === s.id ? "Searching..." : "Run now"}</button>
            <button className="btn btn-danger" disabled={!!busy} onClick={() => void run("delete", async () => { await api(`/searches/${s.id}`, "DELETE"); reload(); })}>Delete</button></div>
        </li>))}</ul>
    </Page>
  );
}
