import { Prisma } from "@job-agent/db";
import argon2 from "argon2";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import type { Deps } from "../app.ts";
import { HttpError } from "../errors.ts";
import type { GoogleAccount } from "../google.ts";
import { COOKIE, createExtensionToken, requireUser, startWebSession } from "../sessions.ts";

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const registerBody = z.object({
  email,
  password: z.string().min(12, "Use at least 12 characters.").max(200),
  fullName: z.string().trim().min(1).max(200),
});
const loginBody = z.object({ email, password: z.string().max(200) });
const deleteBody = z.object({ password: z.string().max(200).default(""), email: z.string().max(254).default("") });
const GOOGLE_COOKIE = "ja_google";
const random = () => randomBytes(32).toString("base64url");
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

const strict = { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } };

export const authRoutes = (deps: Deps): FastifyPluginAsync => async (app) => {
  const { db, storage, config, google } = deps;
  const auth = { onRequest: requireUser(deps) };
  // Verified when the email is unknown, so response time does not reveal which accounts exist.
  const dummyHash = await argon2.hash("no such account");

  app.post("/register", strict, async (request, reply) => {
    const body = registerBody.parse(request.body);
    const passwordHash = await argon2.hash(body.password);
    try {
      const user = await db.user.create({
        data: { email: body.email, passwordHash, profile: { create: { fullName: body.fullName } } },
      });
      await startWebSession(deps, user.id, reply);
      return reply.code(201).send({ id: user.id, email: user.email });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new HttpError(409, "An account with this email already exists.");
      }
      throw error;
    }
  });

  app.post("/login", strict, async (request, reply) => {
    const body = loginBody.parse(request.body);
    const user = await db.user.findUnique({ where: { email: body.email } });
    const valid = await argon2.verify(user?.passwordHash ?? dummyHash, body.password);
    if (!user?.passwordHash || !valid) throw new HttpError(401, "Email or password is incorrect.");
    await startWebSession(deps, user.id, reply);
    return { id: user.id, email: user.email };
  });

  app.get("/google", strict, async (_request, reply) => {
    if (!google) return reply.redirect(`${config.webOrigin}/?error=google-setup`);
    const [state, verifier, nonce] = [random(), random(), random()];
    reply.setCookie(GOOGLE_COOKIE, [state, verifier, nonce].join("."), { path: "/", httpOnly: true, sameSite: "lax", secure: config.cookieSecure, maxAge: 600 });
    return reply.redirect(google.signInUrl(state, createHash("sha256").update(verifier).digest("base64url"), nonce));
  });

  app.get("/google/callback", strict, async (request, reply) => {
    const { code = "", state = "" } = z.object({ code: z.string().max(2000).optional(), state: z.string().max(200).optional() }).catch({}).parse(request.query);
    const [expected = "", verifier = "", nonce = ""] = (request.cookies[GOOGLE_COOKIE] ?? "").split(".");
    reply.clearCookie(GOOGLE_COOKIE, { path: "/" });
    try {
      // The cookie proves that this browser started the sign-in.
      if (!google || !code || !expected || !same(state, expected)) throw new Error("The Google sign-in was cancelled or is too old.");
      await startWebSession(deps, await findOrCreate(await google.account(code, verifier, nonce)), reply);
      return reply.redirect(`${config.webOrigin}/apply`);
    } catch (error) {
      request.log.warn(error);
      return reply.redirect(`${config.webOrigin}/?error=google`);
    }
  });

  async function findOrCreate(account: GoogleAccount): Promise<string> {
    const known = await db.user.findUnique({ where: { googleId: account.id } });
    if (known) return known.id;
    const existing = await db.user.findUnique({ where: { email: account.email } });
    if (!existing) return (await db.user.create({ data: { email: account.email, googleId: account.id, profile: { create: { fullName: account.name } } } })).id;
    if (existing.googleId) throw new Error("This email belongs to another Google account.");
    // Anyone could have registered this address with a password. Google has now confirmed the owner, so older access ends.
    await db.$transaction([
      db.session.deleteMany({ where: { userId: existing.id } }),
      db.user.update({ where: { id: existing.id }, data: { googleId: account.id, passwordHash: null } }),
    ]);
    return existing.id;
  }

  app.post("/logout", auth, async (request, reply) => {
    await db.session.deleteMany({ where: { id: request.sessionId } });
    reply.clearCookie(COOKIE, { path: "/" });
    return reply.code(204).send();
  });

  app.get("/me", auth, async (request) => {
    const { passwordHash, ...user } = await db.user.findUniqueOrThrow({ where: { id: request.userId }, select: { id: true, email: true, createdAt: true, passwordHash: true } });
    return { ...user, hasPassword: !!passwordHash };
  });

  app.get("/extension-tokens", auth, async (request) =>
    db.session.findMany({
      where: { userId: request.userId, kind: "EXTENSION" }, select: { id: true, createdAt: true, expiresAt: true }, orderBy: { createdAt: "desc" },
    }),
  );

  /** The token is returned once and cannot be read again. */
  app.post("/extension-tokens", { ...strict, ...auth }, async (request, reply) => reply.code(201).send(await createExtensionToken(deps, request.userId)));

  app.delete("/extension-tokens/:id", auth, async (request, reply) => {
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    await db.session.deleteMany({ where: { id, userId: request.userId, kind: "EXTENSION" } });
    return reply.code(204).send();
  });

  app.delete("/account", { ...strict, ...auth }, async (request, reply) => {
    const { password, email: typed } = deleteBody.parse(request.body);
    const user = await db.user.findUniqueOrThrow({ where: { id: request.userId } });
    if (user.passwordHash ? !(await argon2.verify(user.passwordHash, password)) : typed.trim().toLowerCase() !== user.email) throw new HttpError(403, user.passwordHash ? "Password is incorrect." : "Type the email address of this account.");
    // Files go first: if this fails the account remains and the user can try again.
    await storage.removeUser(user.id);
    await db.$transaction([
      db.application.deleteMany({ where: { userId: user.id } }),
      db.job.deleteMany({ where: { ownerId: user.id } }),
      db.user.delete({ where: { id: user.id } }),
    ]);
    reply.clearCookie(COOKIE, { path: "/" });
    return reply.code(204).send();
  });
};
