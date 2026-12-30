import { createHash, randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Deps } from "./app.ts";
import { HttpError } from "./errors.ts";

export const COOKIE = "ja_session";
const DAY = 24 * 60 * 60 * 1000;
const WEB_TTL = 14 * DAY;
const EXTENSION_TTL = 90 * DAY;

declare module "fastify" {
  interface FastifyRequest {
    sessionId: string;
    userId: string;
  }
}

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export function registerSessions(app: FastifyInstance, { config }: Deps) {
  app.decorateRequest("userId", "");
  app.decorateRequest("sessionId", "");

  // CSRF defence: browsers attach Origin to cross-site writes, and scripts cannot forge it.
  app.addHook("onRequest", async (request) => {
    if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return;
    // A bearer token is never sent by a browser on its own, and requireUser then ignores the cookie.
    if (bearer(request)) return;
    if (request.headers.origin !== config.webOrigin) throw new HttpError(403, "Request origin not allowed.");
  });
}

function bearer(request: FastifyRequest): string | null {
  return request.headers.authorization?.match(/^Bearer ([\w-]{20,100})$/)?.[1] ?? null;
}

export async function createExtensionToken({ db }: Deps, userId: string) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + EXTENSION_TTL);
  await db.session.create({ data: { userId, kind: "EXTENSION", tokenHash: hashToken(token), expiresAt } });
  return { token, expiresAt };
}

export async function startWebSession({ db, config }: Deps, userId: string, reply: FastifyReply) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + WEB_TTL);
  await db.session.create({ data: { userId, kind: "WEB", tokenHash: hashToken(token), expiresAt } });
  reply.setCookie(COOKIE, token, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: config.cookieSecure,
    expires: expiresAt,
  });
}

/** Route hook: requires a signed-in web user, or also an extension token where that is allowed. */
export function requireUser({ db }: Deps, { extension = false } = {}) {
  return async (request: FastifyRequest) => {
    const extensionToken = bearer(request);
    const token = extensionToken ?? request.cookies[COOKIE];
    const kind = extensionToken ? "EXTENSION" : "WEB";
    const session = token ? await db.session.findUnique({ where: { tokenHash: hashToken(token) } }) : null;
    if (!session || session.kind !== kind || session.expiresAt <= new Date()) {
      throw new HttpError(401, "Sign in to continue.");
    }
    if (extensionToken && !extension) throw new HttpError(403, "Use the dashboard for this action.");
    // Shows when the extension was last in touch.
    if (extensionToken && session.lastUsedAt.getTime() < Date.now() - 60_000) await db.session.updateMany({ where: { id: session.id }, data: { lastUsedAt: new Date() } });
    request.userId = session.userId;
    request.sessionId = session.id;
  };
}
