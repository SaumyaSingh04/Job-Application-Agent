"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { Field, Notice } from "@/components/ui";
import { api, useAction } from "@/lib/api";

export default function SignIn() {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [problem, setProblem] = useState("");
  const { busy, error, run } = useAction();
  useEffect(() => {
    const code = new URLSearchParams(location.search).get("error");
    if (code) setProblem(code === "google-setup" ? "Google sign-in is not set up. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET." : "Google sign-in did not finish. Try again.");
    // With an older session still active, going on would hide that the Google sign-in failed.
    else api("/auth/me").then(() => router.replace("/apply"), () => {});
  }, [router]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    void run("submit", async () => { await api(creating ? "/auth/register" : "/auth/login", "POST", values); router.replace("/apply"); });
  };
  return (
    <main className="grid min-h-screen place-items-center p-5">
      <div className="card w-full max-w-sm space-y-5 p-7">
        <div><p className="text-sm text-muted">Job Agent</p><h1 className="text-xl font-semibold">Sign in</h1></div>
        <Notice error={problem} />
        <a className="btn btn-primary block w-full py-3 text-center" href="/api/auth/google">Continue with Google</a>
        <details><summary className="cursor-pointer text-sm text-muted">Use email and password</summary>
      <form onSubmit={submit} className="mt-4 space-y-4">
        {creating && <Field label="Full name"><input className="input" name="fullName" autoComplete="name" required /></Field>}
        <Field label="Email"><input className="input" name="email" type="email" autoComplete="email" required /></Field>
        <Field label={creating ? "Password (12 characters or more)" : "Password"}><input className="input" name="password" type="password" minLength={creating ? 12 : undefined} autoComplete={creating ? "new-password" : "current-password"} required /></Field>
        <Notice error={error} />
        <button className="btn btn-primary w-full" disabled={!!busy}>{creating ? "Create account" : "Sign in"}</button>
        <button type="button" className="w-full text-sm text-muted underline" onClick={() => setCreating(!creating)}>{creating ? "I already have an account" : "Create an account"}</button>
      </form></details>
      </div>
    </main>
  );
}
