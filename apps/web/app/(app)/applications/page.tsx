"use client";
import Link from "next/link";
import { Empty, Notice, Page } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { date, STATUSES, statusLabel, type Application } from "@/lib/types";

export default function Applications() {
  const { data, error, reload } = useApi<Application[]>("/applications");
  const action = useAction();
  return (
    <Page title="Applications">
      <Notice error={action.error || error} />
      {data && !data.length && <Empty>No applications yet. Open a job and choose Start application.</Empty>}
      {!!data?.length && <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-5">{STATUSES.map((status) => {
        const items = data.filter((a) => a.status === status);
        return <section key={status} className="rounded-xl border border-line p-3"><h2 className="mb-3 flex justify-between text-sm font-medium">{statusLabel(status)}<span className="text-muted">{items.length}</span></h2>
          <ul className="space-y-2">{items.map((a) => <li key={a.id} className="rounded-lg bg-surface p-3"><Link href={`/applications/${a.id}`} className="text-sm font-medium hover:underline">{a.job.title}</Link><p className="mb-2 text-xs text-muted">{[a.job.company, date(a.appliedAt)].filter(Boolean).join(" · ")}</p>
            <select className="input py-1 text-xs" aria-label={`Status of ${a.job.title}`} value={a.status} onChange={(e) => void action.run("status", async () => { await api(`/applications/${a.id}`, "PATCH", { status: e.target.value }); reload(); })}>{STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}</select></li>)}</ul></section>;
      })}</div>}
    </Page>
  );
}
