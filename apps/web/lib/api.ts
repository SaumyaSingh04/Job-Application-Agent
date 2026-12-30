"use client";
import { useCallback, useEffect, useState } from "react";

export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function api<T = void>(path: string, method = "GET", body?: unknown): Promise<T> {
  const form = body instanceof FormData;
  const response = await fetch(`/api${path}`, {
    method,
    headers: body && !form ? { "content-type": "application/json" } : {},
    body: form ? body : body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => { throw new ApiError(0, "The server could not be reached."); });
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 && location.pathname !== "/") location.assign("/");
    const issue = data?.issues?.[0];
    throw new ApiError(response.status, issue ? `${issue.path ? `${issue.path}: ` : ""}${issue.message}` : data?.error ?? "Something went wrong.");
  }
  return data as T;
}

export function useApi<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let current = true;
    api<T>(path).then((value) => { if (current) { setData(value); setError(""); } }, (e: Error) => { if (current) setError(e.message); });
    return () => { current = false; };
  }, [path, version]);
  return { data, error, reload: useCallback(() => setVersion((v) => v + 1), []) };
}

/** Wraps an action with a busy flag and an error message. */
export function useAction() {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const run = async (name: string, action: () => Promise<string | void>) => {
    setBusy(name); setError(""); setMessage("");
    try { setMessage((await action()) ?? ""); } catch (e) { setError(e instanceof Error ? e.message : "Something went wrong."); } finally { setBusy(""); }
  };
  return { busy, error, message, run };
}

export interface Run { id: string; agent: string; status: "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED"; error: string | null; output: Record<string, unknown> | null; createdAt: string }

/** Starts a background run and waits for it to finish. */
export async function runAgent(path: string, body?: unknown): Promise<Run> {
  let run = await api<Run>(path, "POST", body ?? {});
  const deadline = Date.now() + 5 * 60_000;
  while (run.status === "QUEUED" || run.status === "RUNNING") {
    if (Date.now() > deadline) throw new Error("This is taking longer than usual. You will get a notification when it is done.");
    await new Promise((resolve) => setTimeout(resolve, 1500));
    run = await api<Run>(`/runs/${run.id}`);
  }
  if (run.status === "FAILED") throw new Error(run.error ?? "The run failed.");
  return run;
}
