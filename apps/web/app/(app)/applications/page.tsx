"use client";
import Link from "next/link";
import { useState } from "react";
import { Avatar, Empty, Notice, Page, Tabs } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { date, STATUSES, statusLabel, type Application, type Status } from "@/lib/types";

/** Jobs that were not applied to come last, because the daily search adds many. */
const ORDER: Status[] = ["APPLIED", "INTERVIEW", "OFFER", "REJECTED", "SAVED"];
const label = (status: Status) => (status === "SAVED" ? "Not applied yet" : statusLabel(status));

export default function Applications() {
  const { data, error, reload } = useApi<Application[]>("/applications");
  const action = useAction();
  const [tab, setTab] = useState<Status>("APPLIED");
  const items = data?.filter((a) => a.status === tab) ?? [];
  return (
    <Page title="My applications" description="Where you applied and what happened next.">
      <Notice error={action.error || error} />
      {data && <Tabs label="Status" value={tab} onChange={setTab} tabs={ORDER.map((id) => ({ id, label: label(id), count: data.filter((a) => a.status === id).length }))} />}
      {data && !items.length && <Empty>{tab === "APPLIED" ? <>Nothing here yet. <Link href="/apply" className="font-medium text-accent underline">Go to Apply</Link> to send your first application.</> : "Nothing here yet."}</Empty>}
      {!!items.length && <ul className="list">{items.map((a) => (
        <li key={a.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5">
          <Avatar name={a.job.company} />
          <Link href={`/applications/${a.id}`} className="group min-w-0 flex-1 basis-52"><span className="font-medium group-hover:underline">{a.job.title}</span><span className="block text-sm text-muted">{[a.job.company, a.job.location, a.appliedAt && `Applied ${date(a.appliedAt)}`].filter(Boolean).join(" · ")}</span></Link>
          <select className="input w-auto" aria-label={`Status of ${a.job.title}`} value={a.status} onChange={(e) => void action.run("status", async () => { await api(`/applications/${a.id}`, "PATCH", { status: e.target.value }); reload(); })}>{STATUSES.map((s) => <option key={s} value={s}>{label(s)}</option>)}</select>
        </li>))}</ul>}
    </Page>
  );
}
