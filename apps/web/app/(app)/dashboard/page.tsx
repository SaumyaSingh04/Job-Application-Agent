"use client";
import Link from "next/link";
import { StatusChart, WeeklyChart } from "@/components/charts";
import { Avatar, Empty, Notice, Page, Score } from "@/components/ui";
import { useApi } from "@/lib/api";
import type { Job, Status } from "@/lib/types";

interface Analytics { status: Record<Status, number>; jobs: number; strongMatches: number; applied: number; responseRate: number | null; weekly: { week: string; count: number }[]; aiTokens30d: { input: number; output: number } }
const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });

export default function Dashboard() {
  const { data, error } = useApi<Analytics>("/analytics");
  const { data: top } = useApi<{ items: Job[] }>("/jobs?sort=score&pageSize=5");
  const tiles = data && [
    ["Open jobs in your feed", compact.format(data.jobs)], ["Matches of 70% or more", compact.format(data.strongMatches)],
    ["Applications sent", compact.format(data.applied)], ["Reply rate", data.responseRate === null ? "No data" : `${data.responseRate}%`],
    ["AI tokens, last 30 days", compact.format(data.aiTokens30d.input + data.aiTokens30d.output)],
  ];
  return (
    <Page title="Statistics" description="How your job search is going.">
      <Notice error={error} />
      {tiles && <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">{tiles.map(([label, value]) => <div key={label} className="card"><p className="text-sm text-muted">{label}</p><p className="mt-1 text-2xl font-semibold">{value}</p></div>)}</div>}
      {data && <div className="grid gap-4 lg:grid-cols-[3fr_2fr]"><WeeklyChart data={data.weekly} /><StatusChart data={data.status} /></div>}
      <section><h2 className="mb-3 font-medium">Best matches</h2>
        {top && !top.items.length && <Empty>No jobs yet. <Link className="text-ink underline" href="/searches">Add a search</Link> to start.</Empty>}
        <ul className={top?.items.length ? "list" : ""}>{top?.items.map((job) => <li key={job.id}><Link href={`/jobs/${job.id}`} className="flex items-center gap-4 px-4 py-3.5 -outline-offset-2 hover:bg-raised/60"><Avatar name={job.company} /><span className="min-w-0 flex-1"><span className="font-medium">{job.title}</span><span className="block text-sm text-muted">{[job.company, job.location].filter(Boolean).join(" · ")}</span></span><Score value={job.score} estimate={!job.analyzedAt} /></Link></li>)}</ul>
      </section>
    </Page>
  );
}
