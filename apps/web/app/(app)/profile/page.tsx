"use client";
import { useEffect, useState, type FormEvent } from "react";
import { Field, Notice, Page, Tag } from "@/components/ui";
import { useExtension } from "@/lib/extension";
import { api, useAction, useApi } from "@/lib/api";
import { date } from "@/lib/types";

const CURRENCIES = ["INR", "USD", "EUR", "GBP", "AED", "SGD", "CAD", "AUD", "JPY", "CHF"];
interface Profile { fullName: string; headline: string; phone: string; location: string; links: Record<string, string>; skills: string[]; yearsExperience: number | null; desiredTitles: string[]; desiredLocations: string[]; remoteOnly: boolean; minSalary: number | null; salaryCurrency: string | null; workAuthorization: string; noticePeriodDays: number | null }
interface ResumeFile { id: string; fileName: string; sizeBytes: number; isPrimary: boolean; createdAt: string }

export default function ProfilePage() {
  const { data: p, error } = useApi<Profile>("/profile");
  const { busy, error: actionError, message, run } = useAction();
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    const text = (k: string) => String(f.get(k) ?? "").trim();
    const list = (k: string) => text(k).split(",").map((s) => s.trim()).filter(Boolean);
    const number = (k: string) => (text(k) ? Number(text(k)) : null);
    const links = Object.fromEntries(["linkedin", "github", "portfolio"].map((k) => [k, text(k)]).filter(([, v]) => v));
    void run("save", async () => {
      await api("/profile", "PATCH", { fullName: text("fullName"), headline: text("headline"), phone: text("phone"), location: text("location"), links, skills: list("skills"), yearsExperience: number("yearsExperience"), desiredTitles: list("desiredTitles"), desiredLocations: list("desiredLocations"), remoteOnly: f.has("remoteOnly"), minSalary: number("minSalary"), salaryCurrency: text("salaryCurrency") || null, workAuthorization: text("workAuthorization"), noticePeriodDays: number("noticePeriodDays") });
      return "Profile saved. Match scores are being updated.";
    });
  };
  const input = (name: string, label: string, value: string | number | null | undefined, type = "text") => <Field label={label}><input className="input" name={name} type={type} step="any" defaultValue={value ?? ""} /></Field>;
  return (
    <Page title="Profile" description="Used for match scores and to fill in applications.">
      <Notice error={error} />
      <Resumes />
      {p && <form onSubmit={save} className="card grid gap-4 md:grid-cols-2">
        {input("fullName", "Full name", p.fullName)}{input("headline", "Headline", p.headline)}{input("phone", "Phone", p.phone, "tel")}{input("location", "Location", p.location)}
        <div className="md:col-span-2">{input("skills", "Skills, separated by commas", p.skills.join(", "))}</div>
        {input("desiredTitles", "Job titles you want, separated by commas", p.desiredTitles.join(", "))}{input("desiredLocations", "Places you want to work, separated by commas", p.desiredLocations.join(", "))}
        {input("yearsExperience", "Years of experience", p.yearsExperience, "number")}{input("noticePeriodDays", "Notice period in days", p.noticePeriodDays, "number")}
        {input("minSalary", "Minimum yearly salary", p.minSalary, "number")}<Field label="Salary currency"><select className="input" name="salaryCurrency" defaultValue={p.salaryCurrency ?? ""}><option value="">Not set</option>{[...new Set([...CURRENCIES, ...(p.salaryCurrency ? [p.salaryCurrency] : [])])].map((c) => <option key={c}>{c}</option>)}</select></Field>
        {input("workAuthorization", "Work authorization", p.workAuthorization)}{input("linkedin", "LinkedIn", p.links.linkedin, "url")}{input("github", "GitHub", p.links.github, "url")}{input("portfolio", "Portfolio", p.links.portfolio, "url")}
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="remoteOnly" defaultChecked={p.remoteOnly} /> I only want remote jobs</label>
        <div className="space-y-3 md:col-span-2"><Notice error={actionError} message={message} /><button className="btn btn-primary" disabled={!!busy}>Save profile</button></div>
      </form>}
      <Extension />
      <DeleteAccount />
    </Page>
  );
}

function Resumes() {
  const { data, reload } = useApi<ResumeFile[]>("/resumes");
  const { busy, error, run } = useAction();
  const upload = (file: File | undefined) => file && run("upload", async () => { const body = new FormData(); body.append("file", file); await api("/resumes", "POST", body); reload(); });
  return (
    <section className="card space-y-3"><h2 className="font-medium">Resumes</h2>
      <ul className="space-y-2">{data?.map((r) => <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 text-sm"><span className="flex items-center gap-2"><a className="underline" href={`/api/resumes/${r.id}/file`}>{r.fileName}</a>{r.isPrimary && <Tag>Primary</Tag>}<span className="text-muted">{date(r.createdAt)}</span></span>
        <span className="flex gap-2">{!r.isPrimary && <button className="btn" disabled={!!busy} onClick={() => void run("primary", async () => { await api(`/resumes/${r.id}/primary`, "POST"); reload(); })}>Make primary</button>}<button className="btn btn-danger" disabled={!!busy} onClick={() => { if (confirm(`Delete ${r.fileName}?`)) void run("delete", async () => { await api(`/resumes/${r.id}`, "DELETE"); reload(); }); }}>Delete</button></span></li>)}</ul>
      <Field label="Upload a PDF or DOCX, up to 5 MB"><input className="input" type="file" accept=".pdf,.docx" disabled={!!busy} onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} /></Field><Notice error={error} />
    </section>
  );
}

function Extension() {
  const { data, reload } = useApi<{ id: string }[]>("/auth/extension-tokens");
  const { state } = useExtension();
  // Connecting adds an entry to the list.
  useEffect(() => { if (state === "connected") reload(); }, [state, reload]);
  const { busy, error, message, run } = useAction();
  return (
    <section className="card space-y-3"><h2 className="font-medium">Chrome extension</h2>
      <p className="text-sm text-muted">{state === "connected" ? "Connected. It fills in forms that you approved on the Apply page." : state === "checking" ? "Looking for the extension..." : "Not found in this browser. The Apply page shows how to add it."}</p>
      <Notice error={error} message={message} />
      {!!data?.length && <button className="btn" disabled={!!busy} onClick={() => void run("disconnect", async () => { for (const { id } of data) await api(`/auth/extension-tokens/${id}`, "DELETE"); reload(); return "Disconnected in all browsers. It connects again when you open the Apply page."; })}>Disconnect everywhere</button>}</section>
  );
}

function DeleteAccount() {
  const { data: me } = useApi<{ email: string; hasPassword: boolean }>("/auth/me");
  const { busy, error, run } = useAction();
  if (!me) return null;
  return (
    <form className="card space-y-3" onSubmit={(e) => { e.preventDefault(); const typed = new FormData(e.currentTarget).get("confirm"); if (confirm("Permanently delete your account and all your data?")) void run("delete", async () => { await api("/auth/account", "DELETE", me.hasPassword ? { password: typed } : { email: typed }); location.assign("/"); }); }}>
      <h2 className="font-medium">Delete account</h2><Field label={me.hasPassword ? "Password" : `Type ${me.email} to confirm`}><input className="input max-w-sm" type={me.hasPassword ? "password" : "text"} name="confirm" autoComplete={me.hasPassword ? "current-password" : "off"} required /></Field><Notice error={error} /><button className="btn btn-danger" disabled={!!busy}>Delete my account</button></form>
  );
}
