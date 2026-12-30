"use client";
import { useState } from "react";
import { STATUSES, statusLabel, type Status } from "@/lib/types";

const W = 640, H = 200, LEFT = 32, BOTTOM = 24, TOP = 12;

/** Applications sent per week. One series, so the title names it and there is no legend. */
export function WeeklyChart({ data }: { data: { week: string; count: number }[] }) {
  const [active, setActive] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const step = Math.max(1, Math.ceil(Math.max(...data.map((d) => d.count)) / 4));
  const top = step * 4;
  const plot = H - TOP - BOTTOM;
  const band = (W - LEFT) / data.length;
  const y = (value: number) => TOP + plot * (1 - value / top);
  const label = (week: string) => new Date(`${week}T00:00:00Z`).toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC" });
  const point = active === null ? null : data[active];

  return (
    <section className="card min-w-0">
      <div className="mb-4 flex items-center justify-between"><h2 className="font-medium">Applications per week</h2><button className="text-xs text-muted underline" onClick={() => setTable(!table)}>{table ? "Show chart" : "Show table"}</button></div>
      {table ? (
        <table className="w-full text-sm"><thead><tr className="text-left text-muted"><th className="font-normal">Week of</th><th className="text-right font-normal">Applications</th></tr></thead>
          <tbody>{data.map((d) => <tr key={d.week} className="border-t border-line"><td className="py-1">{label(d.week)}</td><td className="text-right tabular-nums">{d.count}</td></tr>)}</tbody></table>
      ) : (
        <div className="overflow-x-auto"><div className="relative min-w-[30rem]">
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Applications sent in each of the last 12 weeks">
            {[0, 1, 2, 3, 4].map((i) => (
              <g key={i}><line x1={LEFT} x2={W} y1={y(i * step)} y2={y(i * step)} stroke={i ? "var(--color-line)" : "var(--color-axis)"} />
                <text x={LEFT - 8} y={y(i * step) + 4} textAnchor="end" fontSize="11" fill="var(--color-muted)">{i * step}</text></g>
            ))}
            {data.map((d, i) => {
              const width = Math.min(24, band - 8), x = LEFT + band * i + (band - width) / 2, h = y(0) - y(d.count), r = Math.min(4, h);
              return (
                <g key={d.week} tabIndex={0} aria-label={`Week of ${label(d.week)}: ${d.count}`} onMouseEnter={() => setActive(i)} onMouseLeave={() => setActive(null)} onFocus={() => setActive(i)} onBlur={() => setActive(null)}>
                  <rect x={LEFT + band * i} y={TOP} width={band} height={plot} fill="transparent" />
                  {d.count > 0 && <path d={`M${x} ${y(0)}V${y(d.count) + r}q0 ${-r} ${r} ${-r}h${width - 2 * r}q${r} 0 ${r} ${r}V${y(0)}Z`} fill="var(--color-accent)" opacity={active === null || active === i ? 1 : 0.55} />}
                  {i % 2 === 1 && <text x={LEFT + band * (i + 0.5)} y={H - 6} textAnchor="middle" fontSize="11" fill="var(--color-muted)">{label(d.week)}</text>}
                </g>
              );
            })}
          </svg>
          {point && <div className="pointer-events-none absolute top-0 -translate-x-1/2 rounded-md border border-line bg-raised px-2.5 py-1.5 text-xs" style={{ left: `${Math.min(88, Math.max(12, ((LEFT + band * (active! + 0.5)) / W) * 100))}%` }}><strong>{point.count}</strong> <span className="text-muted">week of {label(point.week)}</span></div>}
        </div></div>
      )}
    </section>
  );
}

export function StatusChart({ data }: { data: Record<Status, number> }) {
  const max = Math.max(1, ...Object.values(data));
  return (
    <section className="card min-w-0">
      <h2 className="mb-4 font-medium">Applications by status</h2>
      <dl className="space-y-3.5">{STATUSES.map((s) => (
        <div key={s} className="grid grid-cols-[5rem_1fr] items-center gap-3 text-sm" title={`${statusLabel(s)}: ${data[s]}`}>
          <dt className="text-muted">{statusLabel(s)}</dt>
          <dd className="flex items-center gap-2"><span className="h-4 rounded-r bg-accent" style={{ width: `${(data[s] / max) * 85}%` }} /><span className="tabular-nums">{data[s]}</span></dd>
        </div>
      ))}</dl>
    </section>
  );
}
