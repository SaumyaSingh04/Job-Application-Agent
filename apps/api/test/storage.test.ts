import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { Storage } from "../src/storage.ts";

/** Runs the real Cloudinary SDK against a local server that records its requests. */
const requests: { method: string; url: URL; body: string }[] = [];
let status = 200;
const server = createServer((request, response) => {
  const chunks: Buffer[] = [];
  request.on("data", (c: Buffer) => chunks.push(c)).on("end", () => {
    const url = new URL(request.url!, "http://localhost");
    requests.push({ method: request.method!, url, body: Buffer.concat(chunks).toString("latin1") });
    response.statusCode = status;
    if (status !== 200) return response.end(JSON.stringify({ error: { message: "secret detail" } }));
    response.end(url.pathname.endsWith("/download") ? "file content" : JSON.stringify({ result: "ok", public_id: "x", deleted: {} }));
  });
});
let storage: Storage;
beforeAll(async () => {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  // The SDK reads this when it loads, so it is set before the import.
  process.env.CLOUDINARY_URL = `cloudinary://key:topsecret@demo?upload_prefix=http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const { createStorage } = await import("../src/storage.ts");
  storage = createStorage({ cloudinaryUrl: "cloudinary://key:topsecret@demo", storageDir: "" });
});
afterAll(() => { server.close(); });

test("uploads privately, downloads with a signed link and deletes", async () => {
  await storage.save("user/file.pdf", Buffer.from("data"));
  expect((await storage.read("user/file.pdf")).toString()).toBe("file content");
  await storage.remove("user/file.pdf");
  await storage.removeUser("user");
  const [upload, download, destroy, all] = requests;
  expect(upload!.url.pathname).toBe("/v1_1/demo/raw/upload");
  expect(upload!.body).toMatch(/name="type"\s+authenticated/);
  expect(upload!.body).toContain("job-agent/user/file.pdf");
  expect(download!.url.pathname).toBe("/v1_1/demo/raw/download");
  expect(Object.fromEntries(download!.url.searchParams)).toMatchObject({ type: "authenticated", public_id: "job-agent/user/file.pdf", signature: expect.any(String), expires_at: expect.any(String) });
  expect(destroy!.url.pathname).toBe("/v1_1/demo/raw/destroy");
  expect(all!.method).toBe("DELETE");
  expect(all!.url.pathname).toBe("/v1_1/demo/resources/raw/authenticated");
  expect(`${all!.url.search}${all!.body}`).toContain("job-agent");
  expect(JSON.stringify(requests)).not.toContain("topsecret");
});

test("reports failures without provider details", async () => {
  status = 401;
  for (const action of [() => storage.save("a/b.pdf", Buffer.from("x")), () => storage.read("a/b.pdf"), () => storage.remove("a/b.pdf"), () => storage.removeUser("a")]) {
    const error = await action().then(() => null, (e: Error) => e);
    expect(error?.message).toMatch(/^Cloudinary \w+ failed \(401\)\.$/);
  }
});
