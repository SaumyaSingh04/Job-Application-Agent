import type { ReactNode } from "react";

export function Notice({ error, message }: { error?: string; message?: string }) {
  if (error) return <p role="alert" className="rounded-lg border border-critical/40 bg-critical/10 px-3 py-2 text-sm">{error}</p>;
  if (message) return <p role="status" className="rounded-lg border border-good/40 bg-good/10 px-3 py-2 text-sm">{message}</p>;
  return null;
}

export function Page({ title, description, actions, children }: { title: string; description?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto max-w-6xl space-y-6 p-5 md:p-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-2xl font-semibold tracking-tight">{title}</h1>{description && <p className="mt-1 text-sm text-muted">{description}</p>}</div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block"><span className="label">{label}</span>{children}</label>;
}

export const Empty = ({ children }: { children: ReactNode }) => <div className="card py-12 text-center text-sm text-muted">{children}</div>;
export const Tag = ({ children }: { children: ReactNode }) => <span className="inline-block rounded-md border border-line bg-raised px-2 py-0.5 text-xs text-muted">{children}</span>;

export function Score({ value, estimate }: { value: number | null; estimate?: boolean }) {
  if (value === null) return <span className="text-sm text-muted">Not scored</span>;
  return (
    <span className="flex w-24 flex-col gap-1" title={estimate ? "Estimate. Analyze the job for a full score." : undefined}>
      <span className="text-sm font-semibold tabular-nums">{value}%{estimate && <span className="ml-1 font-normal text-muted">est.</span>}</span>
      <span className="h-1.5 rounded-full bg-[#0f4a96]/50"><span className="block h-full rounded-full bg-accent" style={{ width: `${value}%` }} /></span>
    </span>
  );
}
