import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/test/**/*.test.ts", "apps/*/test/**/*.test.ts"],
    // Password hashing and PDF parsing are slow on small machines.
    testTimeout: 30_000,
    maxWorkers: 2,
  },
});
