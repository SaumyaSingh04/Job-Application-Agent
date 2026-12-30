import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDb } from "@job-agent/db";
import { afterAll, beforeAll, expect, test } from "vitest";
import { buildApp } from "../src/app.ts";
import { hashToken } from "../src/sessions.ts";

const url = process.env.TEST_DATABASE_URL ?? "postgresql://jobagent:jobagent@127.0.0.1:55432/jobagent_test";
const origin = "http://localhost:3000";
const password = "correct horse battery";
const db = createDb(url);
const run = Date.now().toString(36);
let storageDir: string;
let app: Awaited<ReturnType<typeof buildApp>>;

beforeAll(async () => {
  storageDir = await mkdtemp(join(tmpdir(), "job-agent-"));
  const config = { databaseUrl: url, redisUrl: "", port: 0, webOrigin: origin, storageDir, cloudinaryUrl: "", trustedProxies: 0, cookieSecure: false };
  app = await buildApp({ db, config, queue: { add: () => Promise.reject(new Error("not used")) } }, { logger: false });
});

afterAll(async () => {
  await db.user.deleteMany({ where: { email: { endsWith: `${run}@example.com` } } });
  await app?.close();
  await db.$disconnect();
  await rm(storageDir, { recursive: true, force: true });
});

let n = 0;
async function signUp() {
  const email = `u${n++}-${run}@example.com`;
  const res = await app.inject({
    method: "POST", url: "/auth/register", headers: { origin }, remoteAddress: `10.0.0.${n}`,
    payload: { email, password, fullName: "Test User" },
  });
  expect(res.statusCode).toBe(201);
  return { id: res.json().id as string, email, cookies: { ja_session: res.cookies[0]!.value } };
}

/** Builds a minimal valid single-page PDF containing `text`. */
function pdf(text: string): Buffer {
  const stream = `BT /F1 12 Tf 20 700 Td (${text}) Tj ET`;
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 900 800]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
    `<</Length ${stream.length}>>stream\n${stream}\nendstream`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
  ];
  let out = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  return Buffer.from(`${out}trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`);
}

function upload(cookies: Record<string, string>, data: Buffer, name = "cv.pdf") {
  const boundary = "----test";
  const head = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/pdf\r\n\r\n`;
  return app.inject({
    method: "POST", url: "/resumes", cookies,
    headers: { origin, "content-type": `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([Buffer.from(head), data, Buffer.from(`\r\n--${boundary}--\r\n`)]),
  });
}

const RESUME = "Asha Rao, Senior TypeScript Engineer. Eight years building PostgreSQL and Node services.";

test("registers, reads the account, and signs out for good", async () => {
  const user = await signUp();
  const me = () => app.inject({ url: "/auth/me", cookies: user.cookies });
  expect((await me()).json()).toMatchObject({ id: user.id, email: user.email });
  expect((await app.inject({ method: "POST", url: "/auth/logout", headers: { origin }, cookies: user.cookies })).statusCode).toBe(204);
  expect((await me()).statusCode).toBe(401);
});

test("stores neither the password nor the session token in plain text", async () => {
  const user = await signUp();
  const row = await db.user.findUniqueOrThrow({ where: { id: user.id }, include: { sessions: true } });
  expect(row.passwordHash).toMatch(/^\$argon2id\$/);
  expect(row.sessions[0]!.tokenHash).toBe(hashToken(user.cookies.ja_session));
});

test("rejects wrong passwords, duplicate emails and weak passwords", async () => {
  const { email } = await signUp();
  const post = (url: string, payload: object) =>
    app.inject({ method: "POST", url, headers: { origin }, remoteAddress: "10.1.0.1", payload });
  expect((await post("/auth/login", { email, password: "wrong password!" })).statusCode).toBe(401);
  expect((await post("/auth/login", { email: email.toUpperCase(), password })).statusCode).toBe(200);
  expect((await post("/auth/register", { email, password, fullName: "X" })).statusCode).toBe(409);
  expect((await post("/auth/register", { email: `w-${email}`, password: "short", fullName: "X" })).statusCode).toBe(400);
});

test("rejects expired sessions and writes from another origin", async () => {
  const user = await signUp();
  const evil = await app.inject({
    method: "PATCH", url: "/profile", headers: { origin: "https://evil.example" }, cookies: user.cookies, payload: { headline: "x" },
  });
  expect(evil.statusCode).toBe(403);
  await db.session.updateMany({ where: { userId: user.id }, data: { expiresAt: new Date(0) } });
  expect((await app.inject({ url: "/auth/me", cookies: user.cookies })).statusCode).toBe(401);
});

test("limits repeated login attempts", async () => {
  const codes: number[] = [];
  for (let i = 0; i < 11; i++) {
    const res = await app.inject({
      method: "POST", url: "/auth/login", headers: { origin }, remoteAddress: "10.2.0.1",
      payload: { email: `none-${run}@example.com`, password: "x" },
    });
    codes.push(res.statusCode);
  }
  expect(codes.slice(0, 10)).toEqual(Array(10).fill(401));
  expect(codes[10]).toBe(429);
});

test("updates the profile and rejects unknown fields", async () => {
  const { cookies } = await signUp();
  const patch = (payload: object) => app.inject({ method: "PATCH", url: "/profile", headers: { origin }, cookies, payload });
  expect((await patch({ skills: ["SQL", "SQL", "Go"], minSalary: 100 })).json()).toMatchObject({
    fullName: "Test User", skills: ["SQL", "Go"], minSalary: 100,
  });
  expect((await patch({ userId: "x" })).statusCode).toBe(400);
  expect((await patch({ links: { github: "javascript:alert(1)" } })).statusCode).toBe(400);
});

test("uploads, reads, downloads and deletes a resume", async () => {
  const { cookies } = await signUp();
  const file = pdf(RESUME);
  const created = await upload(cookies, file);
  expect(created.statusCode, created.body).toBe(201);
  expect(created.json()).toMatchObject({ fileName: "cv.pdf", isPrimary: true });
  const path = `/resumes/${created.json().id}`;
  expect((await app.inject({ url: path, cookies })).json().text).toContain("Senior TypeScript Engineer");
  expect((await app.inject({ url: `${path}/file`, cookies })).rawPayload.equals(file)).toBe(true);
  expect((await upload(cookies, file)).statusCode).toBe(409);
  expect((await app.inject({ method: "DELETE", url: path, headers: { origin }, cookies })).statusCode).toBe(204);
  expect((await app.inject({ url: path, cookies })).statusCode).toBe(404);
});

test("rejects files that are not readable resumes", async () => {
  const { cookies } = await signUp();
  expect((await upload(cookies, Buffer.from("<script>alert(1)</script>"))).statusCode).toBe(422);
  expect((await upload(cookies, pdf("too short"))).statusCode).toBe(422);
  expect((await upload(cookies, Buffer.alloc(5 * 1024 * 1024 + 1))).statusCode).toBe(413);
});

test("keeps one user's resumes hidden from another", async () => {
  const [owner, other] = [await signUp(), await signUp()];
  const { id } = (await upload(owner.cookies, pdf(RESUME))).json();
  for (const path of [`/resumes/${id}`, `/resumes/${id}/file`]) {
    expect((await app.inject({ url: path, cookies: other.cookies })).statusCode).toBe(404);
  }
  const del = await app.inject({ method: "DELETE", url: `/resumes/${id}`, headers: { origin }, cookies: other.cookies });
  expect(del.statusCode).toBe(404);
});

test("deleting the account removes its data and files", async () => {
  const user = await signUp();
  await upload(user.cookies, pdf(RESUME));
  expect(existsSync(join(storageDir, user.id))).toBe(true);
  const remove = (pw: string) =>
    app.inject({ method: "DELETE", url: "/auth/account", headers: { origin }, cookies: user.cookies, payload: { password: pw } });
  expect((await remove("wrong password!")).statusCode).toBe(403);
  expect((await remove(password)).statusCode).toBe(204);
  expect(await db.resume.count({ where: { userId: user.id } })).toBe(0);
  expect(existsSync(join(storageDir, user.id))).toBe(false);
});
