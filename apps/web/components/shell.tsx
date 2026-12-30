"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { api, useApi } from "@/lib/api";
import { date } from "@/lib/types";

const NAV = [["/apply", "Apply"], ["/applications", "My applications"], ["/profile", "Profile"], ["/dashboard", "Statistics"], ["/jobs", "All jobs"], ["/searches", "Saved searches"]] as const;
/** The first entries are all that applying needs. */
const MAIN = 3;
interface Notification { id: string; title: string; body: string; link: string | null; readAt: string | null; createdAt: string }

export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { data, reload } = useApi<{ unread: number; items: Notification[] }>("/notifications");
  const [open, setOpen] = useState(false);
  useEffect(() => { const timer = setInterval(reload, 30_000); return () => clearInterval(timer); }, [reload]);
  useEffect(() => setOpen(false), [path]);

  return (
    <div className="md:grid md:grid-cols-[13rem_1fr]">
      <aside className="border-line md:sticky md:top-0 md:h-screen md:border-r md:p-4">
        <p className="hidden px-3 pb-6 pt-2 text-lg font-semibold tracking-tight md:block">Job Agent</p>
        <nav aria-label="Main" className="flex gap-1 overflow-x-auto border-b border-line p-2 md:flex-col md:border-0 md:p-0">
          {NAV.map(([href, label], i) => {
            const active = path === href || path.startsWith(`${href}/`);
            return <Fragment key={href}>{i === MAIN && <p className="hidden px-3 pb-1 pt-6 text-xs text-muted md:block">More</p>}<Link href={href} aria-current={active ? "page" : undefined} className={`whitespace-nowrap rounded-lg px-3 py-2 text-sm ${active ? "bg-raised font-medium" : "text-muted hover:text-ink"}`}>{label}</Link></Fragment>;
          })}
        </nav>
      </aside>
      <div>
        <div className="relative flex justify-end gap-2 border-b border-line px-5 py-3">
          <button className="btn" aria-expanded={open} onClick={() => { setOpen(!open); if (!open && data?.unread) void api("/notifications/read", "POST", {}).then(reload); }}>
            Notifications{data?.unread ? <span className="ml-2 rounded-full bg-accent-strong px-1.5 text-xs text-white">{data.unread}</span> : null}
          </button>
          <button className="btn" onClick={() => void api("/auth/logout", "POST").finally(() => location.assign("/"))}>Sign out</button>
          {open && (
            <div className="absolute right-5 top-14 z-20 max-h-96 w-80 overflow-y-auto rounded-xl border border-line bg-raised p-2 shadow-2xl">
              {!data?.items.length && <p className="p-3 text-sm text-muted">No notifications yet.</p>}
              {data?.items.map((n) => <Link key={n.id} href={n.link ?? "/dashboard"} className="block rounded-lg p-3 text-sm hover:bg-surface">{n.title}<span className="mt-0.5 block text-xs text-muted">{[n.body, date(n.createdAt)].filter(Boolean).join(" · ")}</span></Link>)}
            </div>
          )}
        </div>
        <main>{children}</main>
      </div>
    </div>
  );
}
