import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadEnv } from "dotenv";
import { z } from "zod";

const root = fileURLToPath(new URL("../../../", import.meta.url));

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  API_PORT: z.coerce.number().int().default(4000),
  WEB_ORIGIN: z.url().default("http://localhost:3000"),
  CLOUDINARY_URL: z.union([z.literal(""), z.string().regex(/^cloudinary:\/\/[^:@/]+:[^:@/]+@[\w-]+$/, "Copy the full value from the Cloudinary dashboard.")]).default(""),
  STORAGE_DIR: z.string().default(".data/uploads"),
  TRUSTED_PROXIES: z.coerce.number().int().min(0).default(0),
  COOKIE_SECURE: z.enum(["true", "false"]).default("false"),
});

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  if (env === process.env) loadEnv({ path: resolve(root, ".env"), quiet: true });
  const v = schema.parse(env);
  return {
    databaseUrl: v.DATABASE_URL,
    redisUrl: v.REDIS_URL,
    port: v.API_PORT,
    webOrigin: new URL(v.WEB_ORIGIN).origin,
    cloudinaryUrl: v.CLOUDINARY_URL,
    storageDir: resolve(root, v.STORAGE_DIR),
    trustedProxies: v.TRUSTED_PROXIES,
    cookieSecure: v.COOKIE_SECURE === "true",
  };
}

export type Config = ReturnType<typeof loadConfig>;
