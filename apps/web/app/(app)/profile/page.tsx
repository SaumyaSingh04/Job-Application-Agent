"use client";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Field, Notice, Page, Tag } from "@/components/ui";
import { useExtension } from "@/lib/extension";
import { api, useAction, useApi } from "@/lib/api";
import { date } from "@/lib/types";

const CURRENCIES = ["INR", "USD", "EUR", "GBP", "AED", "SGD", "CAD", "AUD", "JPY", "CHF"];
interface Profile { fullName: string; headline: string; phone: string; location: string; links: Record<string, string>; skills: string[]; yearsExperience: number | null; desiredTitles: string[]; desiredLocations: string[]; remoteOnly: boolean; minSalary: number | null; salaryCurrency: string | null; workAuthorization: string; noticePeriodDays: number | null; expectedSalary: string; currentSalary: string; relocate: string; heardFrom: string; extraFacts: string; gender: string; citizenship: string; workCountries: string[] }
interface ResumeFile { id: string; fileName: string; sizeBytes: number; isPrimary: boolean; createdAt: string }

function Group({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return <fieldset className="grid gap-4 border-t border-line pt-6 first:border-0 first:pt-0 md:grid-cols-2"><legend className="sr-only">{title}</legend><div className="md:col-span-2"><h2 className="text-lg font-semibold">{title}</h2><p className="text-sm text-muted">{hint}</p></div>{children}</fieldset>;
}

export default function ProfilePage() {
  const { data: p, error } = useApi<Profile>("/profile");
  const { busy, error: actionError, message, run } = useAction();
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    const text = (k: string) => String(f.get(k) ?? "").trim();
    const list = (k: string) => text(k).split(",").map((s) => s.trim()).filter(Boolean);
    const number = (k: string) => (text(k) ? Number(text(k)) : null);
    const links = Object.fromEntries(Object.entries({ ...p?.links, linkedin: text("linkedin"), github: text("github"), portfolio: text("portfolio") }).filter(([, v]) => v));
    void run("save", async () => {
      await api("/profile", "PATCH", { fullName: text("fullName"), headline: text("headline"), phone: text("phone"), location: text("location"), links, skills: list("skills"), yearsExperience: number("yearsExperience"), desiredTitles: list("desiredTitles"), desiredLocations: list("desiredLocations"), remoteOnly: f.has("remoteOnly"), minSalary: number("minSalary"), salaryCurrency: text("salaryCurrency") || null, workAuthorization: text("workAuthorization"), noticePeriodDays: number("noticePeriodDays"),
        expectedSalary: text("expectedSalary"), currentSalary: text("currentSalary"), relocate: text("relocate"), heardFrom: text("heardFrom"), extraFacts: text("extraFacts"), gender: text("gender"), citizenship: text("citizenship"), workCountries: list("workCountries") });
      return "Profile saved. Match scores are being updated.";
    });
  };
  const input = (name: string, label: string, value: string | number | null | undefined, type = "text") => <Field label={label}><input className="input" name={name} type={type} step="any" defaultValue={value ?? ""} /></Field>;
  return (
    <Page title="Profile" description="Fill this in once. It is used on every form and to find jobs that suit you.">
      <Notice error={error} />
      <Resumes />
      {p && <form onSubmit={save} className="card space-y-7 md:p-7">
        <Group title="About you" hint="Goes on every application.">
          {input("fullName", "Full name", p.fullName)}{input("phone", "Phone", p.phone, "tel")}{input("location", "City and country", p.location)}{input("headline", "Headline", p.headline)}
          {input("linkedin", "LinkedIn", p.links.linkedin, "url")}{input("github", "GitHub", p.links.github, "url")}{input("portfolio", "Portfolio website", p.links.portfolio, "url")}
        </Group>
        <Group title="The job you want" hint="Decides which jobs are a good match.">
          <div className="md:col-span-2">{input("skills", "Skills, separated by commas", p.skills.join(", "))}</div>
          {input("desiredTitles", "Job titles you want, separated by commas", p.desiredTitles.join(", "))}{input("desiredLocations", "Places you want to work, separated by commas", p.desiredLocations.join(", "))}
          {input("yearsExperience", "Years of experience", p.yearsExperience, "number")}{input("minSalary", "Minimum yearly salary", p.minSalary, "number")}
          <Field label="Salary currency"><select className="input" name="salaryCurrency" defaultValue={p.salaryCurrency ?? ""}><option value="">Not set</option>{[...new Set([...CURRENCIES, ...(p.salaryCurrency ? [p.salaryCurrency] : [])])].map((c) => <option key={c}>{c}</option>)}</select></Field>
          <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" className="size-4" name="remoteOnly" defaultChecked={p.remoteOnly} /> I only want remote jobs</label>
        </Group>
        <Group title="Answers to common questions" hint="An empty box means the form waits for you when a company asks.">
          {input("noticePeriodDays", "Notice period in days", p.noticePeriodDays, "number")}{input("currentSalary", "Current salary", p.currentSalary)}{input("expectedSalary", "Expected salary", p.expectedSalary)}
          <Field label="Willing to relocate"><select className="input" name="relocate" defaultValue={p.relocate}><option value="">Ask me each time</option><option>Yes</option><option>No</option></select></Field>
          {input("heardFrom", "How you usually hear about jobs", p.heardFrom)}
          <Field label="Gender, for forms that ask"><select className="input" name="gender" defaultValue={p.gender}><option value="">Ask me each time</option>{["Female", "Male", "Non-binary", "Prefer not to say"].map((g) => <option key={g}>{g}</option>)}</select></Field>
          {input("citizenship", "Citizen of (country)", p.citizenship)}{input("workAuthorization", "Work authorization", p.workAuthorization)}
          <div className="md:col-span-2">{input("workCountries", "Countries where you can work without visa sponsorship, separated by commas", p.workCountries.join(", "))}</div>
          <div className="md:col-span-2"><Field label="Other facts for company questions, for example the tools you use"><textarea className="input" name="extraFacts" rows={3} maxLength={2000} defaultValue={p.extraFacts} /></Field></div>
        </Group>
        <div className="space-y-3"><Notice error={actionError} message={message} /><button className="btn btn-primary px-6 py-2.5" disabled={!!busy}>Save profile</button></div>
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
