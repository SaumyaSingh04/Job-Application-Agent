/** Runs on the Job Agent website, so that its buttons can connect and start the extension. Other pages are ignored. */
const DEFAULT_WEB = "http://localhost:3000";
const say = (message: object) => window.postMessage({ from: "job-agent-extension", ...message }, location.origin);

window.addEventListener("message", (event: MessageEvent<{ from?: string; type?: string; token?: unknown }>) => {
  if (event.source !== window || event.origin !== location.origin || event.data?.from !== "job-agent-web") return;
  const { type, token } = event.data;
  void (async () => {
    const stored = await chrome.storage.local.get(["webUrl", "token"]) as { webUrl?: string; token?: string };
    if (location.origin !== (stored.webUrl ?? DEFAULT_WEB)) return;
    if (type === "connect" && typeof token === "string" && token) {
      await chrome.storage.local.set({ webUrl: location.origin, apiUrl: `${location.origin}/api`, token });
      say({ type: "state", connected: true });
    } else if (type === "hello") say({ type: "state", connected: await works(stored.token) });
    // Only starts what the user has already approved: the background script asks the server for that list.
    else if (type === "start") say({ type: "started", ...await chrome.runtime.sendMessage({ type: "start" }) });
  })().catch(() => say({ type: "started", error: "The extension was updated. Reload this page and try again." }));
});
/** Access ends when the user disconnects or signs in with Google for the first time. The page then connects again. */
async function works(token?: string): Promise<boolean> {
  if (!token) return false;
  const { status } = await fetch("/api/hunt/queue", { credentials: "omit", headers: { authorization: `Bearer ${token}` } });
  if (status === 401) await chrome.storage.local.remove("token");
  return status !== 401;
}
say({ type: "hello" });
