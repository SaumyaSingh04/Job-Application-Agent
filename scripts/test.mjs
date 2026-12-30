/**
 * Runs Vitest from a path with an upper-case drive letter. VS Code on Windows opens terminals
 * at "c:\...", which makes Vitest load twice and fail with "failed to find the runner".
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const upper = (path) => path.replace(/^[a-z]:/, (drive) => drive.toUpperCase());
const root = upper(fileURLToPath(new URL("..", import.meta.url)));
const vitest = upper(fileURLToPath(new URL("../node_modules/vitest/vitest.mjs", import.meta.url)));
process.chdir(root);
const { status } = spawnSync(process.execPath, [vitest, "run", ...process.argv.slice(2)], { cwd: root, stdio: "inherit" });
process.exit(status ?? 1);
