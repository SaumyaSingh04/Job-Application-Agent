import type { ReactNode } from "react";

const ICONS = {
  apply: "M22 2 11 13M22 2l-7 20-4-9-9-4 20-7Z", folder: "M4 7h16v12H4zM9 7V5h6v2M4 12h16", user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21c0-4 3.6-6 8-6s8 2 8 6",
  chart: "M5 20V11M12 20V4M19 20v-6", list: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01", search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM20 20l-4-4",
  bell: "M6 16V11a6 6 0 1 1 12 0v5l2 2H4l2-2ZM10 21h4", out: "M10 4H5v16h5M14 8l4 4-4 4M18 12H9",
} as const;
export type IconName = keyof typeof ICONS;
export const Icon = ({ name }: { name: IconName }) => <svg viewBox="0 0 24 24" className="size-[1.15rem] shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[name]} /></svg>;

export function Notice({ error, message }: { error?: string; message?: string }) {
  if (error) return <p role="alert" className="rounded-lg border border-critical/40 bg-critical/10 px-3 py-2 text-sm">{error}</p>;
  if (message) return <p role="status" className="rounded-lg border border-good/40 bg-good/10 px-3 py-2 text-sm">{message}</p>;
  return null;
}

export function Page({ title, description, actions, children }: { title: string; description?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto max-w-5xl space-y-6 p-5 md:px-8 md:py-9">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-balance text-[1.7rem] font-semibold leading-tight tracking-tight">{title}</h1>{description && <p className="mt-1 text-muted">{description}</p>}</div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block"><span className="label">{label}</span>{children}</label>;
}

/** A row of views with how many things each one holds. */
export function Tabs<T extends string>({ label, value, onChange, tabs }: { label: string; value: T; onChange: (tab: T) => void; tabs: { id: T; label: string; count: number; alert?: boolean }[] }) {
  return (
    <div role="group" aria-label={label} className="flex gap-1 overflow-x-auto border-b border-line">
      {tabs.map((tab) => (
        <button key={tab.id} type="button" aria-pressed={tab.id === value} onClick={() => onChange(tab.id)}
          className={`-mb-px flex cursor-pointer items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium -outline-offset-2 transition-colors ${tab.id === value ? "border-accent" : "border-transparent text-muted hover:text-ink"}`}>
          {tab.label}<span className={`rounded-full px-2 py-0.5 text-xs tabular-nums ${tab.alert && tab.count ? "bg-warning/15 text-warning" : "bg-raised text-muted"}`}>{tab.count}</span>
        </button>
      ))}
    </div>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => <div className="rounded-2xl border border-dashed border-axis px-5 py-14 text-center text-muted">{children}</div>;
const TONES = { plain: "bg-raised text-muted", good: "bg-good/12 text-good", warning: "bg-warning/15 text-warning", busy: "bg-accent/12 text-accent" };
export type Tone = keyof typeof TONES;
export const Tag = ({ children, tone = "plain" }: { children: ReactNode; tone?: Tone }) => <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${TONES[tone]}`}>{children}</span>;
/** The first letter of a company, which makes a long list easier to scan. */
export const Avatar = ({ name }: { name: string }) => <span aria-hidden="true" className="hidden size-10 shrink-0 place-items-center rounded-xl bg-raised font-semibold text-muted sm:grid">{(name.match(/[\p{L}\p{N}]/u)?.[0] ?? "?").toUpperCase()}</span>;

export function Score({ value, estimate }: { value: number | null; estimate?: boolean }) {
  if (value === null) return <span className="w-20 shrink-0 text-xs text-muted">Not scored</span>;
  return (
    <span className="flex w-20 shrink-0 flex-col gap-1.5" title={estimate ? "Estimate. Analyze the job for a full score." : undefined}>
      <span className="text-sm font-semibold leading-none tabular-nums">{value}% <span className="font-normal text-muted">match</span></span>
      <span className="h-1 rounded-full bg-raised"><span className="block h-full rounded-full bg-accent" style={{ width: `${value}%` }} /></span>
    </span>
  );
}
