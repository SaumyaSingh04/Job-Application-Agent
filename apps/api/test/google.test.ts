import { createDb } from "@job-agent/db";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { buildApp } from "../src/app.ts";
import { createGoogle } from "../src/google.ts";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://jobagent:jobagent@127.0.0.1:55432/jobagent_test";
const origin = "http://localhost:3000";
const db = createDb(url);
const run = `g${Date.now().toString(36)}`;
let claims: Record<string, unknown> = {};
let app: Awaited<ReturnType<typeof buildApp>>;
const send = vi.fn(async () => Response.json({ id_token: `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.x` }));

beforeAll(async () => {
  const google = createGoogle({ GOOGLE_CLIENT_ID: "client", GOOGLE_CLIENT_SECRET: "secret" }, origin, send as unknown as typeof fetch);
  app = await buildApp({ db, google, queue: { add: vi.fn() }, config: { databaseUrl: url, redisUrl: "", port: 0, webOrigin: origin, storageDir: "unused", cloudinaryUrl: "", trustedProxies: 0, cookieSecure: false } }, { logger: false });
});
afterAll(async () => { await db.user.deleteMany({ where: { email: { startsWith: run } } }); await app?.close(); await db.$disconnect(); });

let ip = 0;
async function signIn(over: Record<string, unknown> = {}, tamper: (state: string) => string = (s) => s) {
  const remoteAddress = `10.9.0.${++ip}`;
  const start = await app.inject({ url: "/auth/google", remoteAddress });
  const to = new URL(start.headers.location as string);
  expect(to.origin + to.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
  expect(to.searchParams.get("redirect_uri")).toBe(`${origin}/api/auth/google/callback`);
  claims = { iss: "https://accounts.google.com", aud: "client", sub: `${run}-1`, exp: Date.now() / 1000 + 60, nonce: to.searchParams.get("nonce"), email: `${run}@Example.com`, email_verified: true, name: "Asha Rao", ...over };
  const back = await app.inject({ url: `/auth/google/callback?code=c&state=${tamper(to.searchParams.get("state")!)}`, cookies: { ja_google: start.cookies[0]!.value }, remoteAddress });
  return { to: back.headers.location, session: back.cookies.find((c) => c.name === "ja_session")?.value };
}
const me = (session = "") => app.inject({ url: "/auth/me", cookies: { ja_session: session } });

test("creates an account, then signs in to the same one", async () => {
  const [first, second] = [await signIn(), await signIn({ email: `${run}-renamed@example.com` })];
  expect(first.to).toBe(`${origin}/apply`);
  const a = (await me(first.session)).json();
  expect(a).toMatchObject({ email: `${run}@example.com`, hasPassword: false });
  expect((await me(second.session)).json().id).toBe(a.id);
  expect((await app.inject({ method: "POST", url: "/auth/login", headers: { origin }, payload: { email: a.email, password: "no such account" } })).statusCode).toBe(401);
});

test("taking over an existing address ends its password and sessions but keeps its data", async () => {
  const email = `${run}-old@example.com`;
  const payload = { email, password: "correct horse battery", fullName: "Kept Name" };
  const old = await app.inject({ method: "POST", url: "/auth/register", headers: { origin }, payload });
  const { session } = await signIn({ sub: `${run}-2`, email });
  expect((await me(session)).json().id).toBe(old.json().id);
  expect((await me(old.cookies[0]!.value)).statusCode).toBe(401);
  expect((await app.inject({ method: "POST", url: "/auth/login", headers: { origin }, payload })).statusCode).toBe(401);
  expect(await db.profile.findUnique({ where: { userId: old.json().id } })).toMatchObject({ fullName: "Kept Name" });
  const remove = (body: object) => app.inject({ method: "DELETE", url: "/auth/account", headers: { origin }, cookies: { ja_session: session! }, payload: body });
  expect((await remove({ password: "" })).statusCode).toBe(403);
  expect((await remove({ email })).statusCode).toBe(204);
});

test.each([
  ["an unverified address", { email_verified: false }], ["a token for another app", { aud: "other" }], ["a replayed token", { nonce: "old" }], ["an expired token", { exp: 1 }], ["another issuer", { iss: "https://evil.example" }],
])("refuses %s", async (_name, over) => expect(await signIn({ sub: `${run}-3`, email: `${run}-3@example.com`, ...over })).toEqual({ to: `${origin}/?error=google`, session: undefined }));

test("refuses a sign-in that this browser did not start", async () => {
  expect(await signIn({}, () => "forged")).toEqual({ to: `${origin}/?error=google`, session: undefined });
});
