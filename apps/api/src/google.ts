import { z } from "zod";

export interface GoogleAccount { id: string; email: string; name: string }
export interface Google {
  /** Where to send the browser to sign in. */
  signInUrl(state: string, challenge: string, nonce: string): string;
  account(code: string, verifier: string, nonce: string): Promise<GoogleAccount>;
}

const ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
const claims = z.object({ iss: z.string(), aud: z.string(), sub: z.string().min(1), exp: z.number(), nonce: z.string(), email: z.email(), email_verified: z.literal(true), name: z.string().default("") });

/** Sign-in with Google, or null when it is not set up. */
export function createGoogle({ GOOGLE_CLIENT_ID: id = "", GOOGLE_CLIENT_SECRET: secret = "" }: NodeJS.ProcessEnv, webOrigin: string, send: typeof fetch = fetch): Google | null {
  if (!id.trim() || !secret.trim()) return null;
  const redirect = `${webOrigin}/api/auth/google/callback`;
  return {
    signInUrl: (state, challenge, nonce) => `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
      client_id: id.trim(), redirect_uri: redirect, response_type: "code", scope: "openid email profile", state, nonce,
      code_challenge: challenge, code_challenge_method: "S256", prompt: "select_account",
    })}`,
    async account(code, verifier, nonce) {
      const response = await send("https://oauth2.googleapis.com/token", {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
        body: new URLSearchParams({ client_id: id.trim(), client_secret: secret.trim(), code, code_verifier: verifier, grant_type: "authorization_code", redirect_uri: redirect }),
      });
      if (!response.ok) throw new Error(`Google refused the sign-in (${response.status}).`);
      const { id_token } = z.object({ id_token: z.string() }).parse(await response.json());
      // The token comes straight from Google over TLS, so its signature does not need checking (OpenID Connect Core 3.1.3.7).
      const token = claims.parse(JSON.parse(Buffer.from(id_token.split(".")[1] ?? "", "base64url").toString()));
      if (!ISSUERS.includes(token.iss) || token.aud !== id.trim() || token.nonce !== nonce || token.exp * 1000 < Date.now()) throw new Error("Google sent a token that is not for this sign-in.");
      return { id: token.sub, email: token.email.toLowerCase(), name: token.name.slice(0, 200) };
    },
  };
}
