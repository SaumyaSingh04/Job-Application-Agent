"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";

type Message = { from?: string; type?: string; connected?: boolean; error?: string };
const send = (message: object) => window.postMessage({ from: "job-agent-web", ...message }, location.origin);

function listen(handle: (message: Message) => void) {
  const listener = (event: MessageEvent<Message>) => { if (event.source === window && event.data?.from === "job-agent-extension") handle(event.data); };
  window.addEventListener("message", listener);
  return () => window.removeEventListener("message", listener);
}

/** Finds the Chrome extension and connects it to the signed-in account. */
export function useExtension() {
  const [state, setState] = useState<"checking" | "missing" | "connected">("checking");
  const connect = useCallback(async () => { send({ type: "connect", token: (await api<{ token: string }>("/auth/extension-tokens", "POST")).token }); }, []);
  useEffect(() => {
    let connecting = false;
    const stop = listen((message) => {
      if (message.type === "hello") send({ type: "hello" });
      if (message.type !== "state") return;
      if (message.connected) setState("connected");
      else if (!connecting) { connecting = true; void connect().catch(() => setState("missing")); }
    });
    send({ type: "hello" });
    const timer = setTimeout(() => setState((now) => (now === "checking" ? "missing" : now)), 3000);
    return () => { stop(); clearTimeout(timer); };
  }, [connect]);
  return { state, connect };
}

/** Asks the extension to work through the approved applications. */
export const startExtension = () => new Promise<void>((resolve, reject) => {
  const finish = (error?: string) => { stop(); clearTimeout(timer); if (error) reject(new Error(error)); else resolve(); };
  const stop = listen((message) => { if (message.type === "started") finish(message.error); });
  const timer = setTimeout(() => finish("The Chrome extension did not answer. Reload this page and try again."), 15_000);
  send({ type: "start" });
});
