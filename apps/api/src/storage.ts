import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { v2 as cloudinary } from "cloudinary";

/** Private file storage. Keys look like "<user id>/<file id>.pdf". */
export interface Storage {
  save(key: string, data: Buffer): Promise<void>;
  read(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
  removeUser(userId: string): Promise<void>;
}

export function createStorage({ cloudinaryUrl, storageDir }: { cloudinaryUrl: string; storageDir: string }): Storage {
  return cloudinaryUrl ? cloudinaryStorage(cloudinaryUrl) : localStorage(storageDir);
}

function localStorage(root: string): Storage {
  return {
    async save(key, data) {
      await mkdir(dirname(join(root, key)), { recursive: true });
      await writeFile(join(root, key), data, { flag: "wx", mode: 0o600 });
    },
    read: (key) => readFile(join(root, key)),
    remove: (key) => rm(join(root, key), { force: true }),
    removeUser: (userId) => rm(join(root, userId), { recursive: true, force: true }),
  };
}

/**
 * Files are "authenticated" raw assets, so they have no public address. The API downloads them with
 * a signed, short-lived link that is never sent to the browser.
 */
function cloudinaryStorage(rawUrl: string): Storage {
  const url = new URL(rawUrl);
  const account = { cloud_name: url.hostname, api_key: decodeURIComponent(url.username), api_secret: decodeURIComponent(url.password) };
  const asset = { ...account, resource_type: "raw", type: "authenticated" } as const;
  const publicId = (key: string) => `job-agent/${key}`;

  return {
    save: (key, data) => new Promise((resolve, reject) => {
      cloudinary.uploader
        .upload_stream({ ...asset, public_id: publicId(key), overwrite: false, timeout: 60_000 }, (error, result) =>
          error || !result ? reject(fail("upload", error)) : resolve())
        .end(data);
    }),
    async read(key) {
      const link = cloudinary.utils.private_download_url(publicId(key), "", { ...asset, expires_at: Math.floor(Date.now() / 1000) + 60 });
      const response = await fetch(link, { signal: AbortSignal.timeout(60_000) }).catch(() => null);
      // The link is a credential, so it is kept out of the error.
      if (!response?.ok) throw new Error(`Cloudinary download failed (${response?.status ?? "no response"}).`);
      return Buffer.from(await response.arrayBuffer());
    },
    async remove(key) {
      const { result } = await cloudinary.uploader.destroy(publicId(key), { ...asset, invalidate: true }).catch((error) => { throw fail("delete", error); });
      if (result !== "ok" && result !== "not found") throw new Error(`Cloudinary delete failed (${result}).`);
    },
    async removeUser(userId) {
      await cloudinary.api.delete_resources_by_prefix(`${publicId(userId)}/`, { ...asset, invalidate: true }).catch((error) => { throw fail("delete", error); });
    },
  };
}

function fail(action: string, cause: unknown) {
  const { http_code, error } = (cause ?? {}) as { http_code?: number; error?: { http_code?: number } };
  return new Error(`Cloudinary ${action} failed (${http_code ?? error?.http_code ?? "no response"}).`);
}
