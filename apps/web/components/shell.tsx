"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { Icon, type IconName } from "@/components/ui";
import { api, useApi } from "@/lib/api";
import { date } from "@/lib/types";

const NAV: readonly [string, string, IconName][] = [["/apply", "Apply", "apply"], ["/applications", "My applications", "folder"], ["/profile", "Profile", "user"], ["/dashboard", "Statistics", "chart"], ["/jobs", "All jobs", "list"], ["/searches", "Saved searches", "search"]];
/** The first entries are all that applying needs. */
const MAIN = 3;
interface Notification { id: string; title: string; body: string; link: string | null; readAt: string | null; createdAt: string }

export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { data, reload } = useApi<{ unread: number; items: Notification[] }>("/notifications");
  const [open, setOpen] = useState(false);
  useEffect(() => { const timer = setInterval(reload, 30_000); return () => clearInterval(timer); }, [reload]);
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    addEventListener("keydown", close);
    return () => removeEventListener("keydown", close);
  }, [open]);
  const item = "flex w-full items-center gap-3 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition-colors";

  return (
    <div className="md:grid md:grid-cols-[14.5rem_1fr]">
      <aside className="relative z-20 border-b border-line bg-surface md:sticky md:top-0 md:flex md:h-screen md:flex-col md:border-b-0 md:border-r md:p-4">
        <p className="flex items-center gap-2.5 px-4 pb-1 pt-4 font-semibold tracking-tight md:px-2 md:pb-7 md:pt-2 md:text-lg"><span className="grid size-8 place-items-center rounded-lg bg-accent-strong text-on-accent"><Icon name="apply" /></span>Job Agent</p>
        <nav aria-label="Main" className="flex gap-1 overflow-x-auto p-2 md:flex-col md:p-0">
          {NAV.map(([href, label, icon], i) => {
            const active = path === href || path.startsWith(`${href}/`);
            return <Fragment key={href}>{i === MAIN && <p className="hidden px-3 pb-1 pt-6 text-xs text-muted md:block">More</p>}<Link href={href} aria-current={active ? "page" : undefined} className={`${item} ${active ? "bg-accent/12 text-accent" : "text-muted hover:bg-raised hover:text-ink"}`}><Icon name={icon} />{label}</Link></Fragment>;
          })}
        </nav>
        <div className="absolute right-3 top-3 flex gap-1 md:static md:mt-auto md:flex-col">
          <button className={`${item} cursor-pointer text-muted hover:bg-raised hover:text-ink`} aria-expanded={open} onClick={() => { setOpen(!open); if (!open && data?.unread) void api("/notifications/read", "POST", {}).then(reload); }}>
            <Icon name="bell" /><span className="sr-only md:not-sr-only">Notifications</span>{data?.unread ? <span className="rounded-full bg-accent-strong px-1.5 text-xs text-on-accent md:ml-auto">{data.unread}</span> : null}
          </button>
          <button className={`${item} cursor-pointer text-muted hover:bg-raised hover:text-ink`} onClick={() => void api("/auth/logout", "POST").finally(() => location.assign("/"))}><Icon name="out" /><span className="sr-only md:not-sr-only">Sign out</span></button>
          {open && (
            <div className="absolute right-0 top-11 max-h-96 w-80 max-w-[90vw] overflow-y-auto rounded-xl border border-line bg-surface p-2 shadow-xl md:bottom-4 md:left-full md:right-auto md:top-auto md:ml-2">
              {!data?.items.length && <p className="p-3 text-sm text-muted">No notifications yet.</p>}
              {data?.items.map((n) => <Link key={n.id} href={n.link ?? "/apply"} onClick={() => setOpen(false)} className="block rounded-lg p-3 text-sm hover:bg-raised">{n.title}<span className="mt-0.5 block text-xs text-muted">{[n.body, date(n.createdAt)].filter(Boolean).join(" · ")}</span></Link>)}
            </div>
          )}
        </div>
      </aside>
      <main className="min-w-0">{children}</main>
    </div>
  );
}
