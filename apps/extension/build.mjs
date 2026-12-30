import { cp, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const path = (name) => fileURLToPath(new URL(name, import.meta.url));
await mkdir(path("dist"), { recursive: true });
await build({ entryPoints: [path("src/popup.ts"), path("src/background.ts"), path("src/bridge.ts")], outdir: path("dist"), bundle: true, format: "esm", target: "chrome116" });
for (const file of ["manifest.json", "popup.html", "icon.png"]) await cp(path(file), path(`dist/${file}`));
console.log("Built apps/extension/dist");
