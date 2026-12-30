/** Checks the OpenRouter and Cloudinary keys in .env with one small real request each. Usage: npm run check:keys */
import { config } from "dotenv";
import { z } from "zod";
import { createStorage } from "../apps/api/src/storage.ts";
import { createAi, DEFAULT_MODEL } from "../packages/core/src/ai.ts";

config({ quiet: true });
const { OPENROUTER_API_KEY: apiKey = "", OPENROUTER_MODEL: model = "", CLOUDINARY_URL: cloudinaryUrl = "" } = process.env;

async function check(name: string, configured: boolean, run: () => Promise<string>) {
  if (!configured) return console.log(`${name}: not set`);
  try {
    console.log(`${name}: working. ${await run()}`);
  } catch (error) {
    console.log(`${name}: FAILED. ${error instanceof Error ? error.message : error}`);
    process.exitCode = 1;
  }
}

await Promise.all([
  check("OpenRouter", !!apiKey, async () => {
    let tokens = 0;
    const ai = createAi({ apiKey, model }, (input, output) => { tokens = input + output; });
    await ai.generate({ schema: z.object({ skills: z.array(z.string()) }), system: "Extract skills.", data: { text: "Go and SQL" }, task: "List the skills.", effort: "low" });
    return `Model ${model || DEFAULT_MODEL}, ${tokens} tokens used.`;
  }),
  check("Cloudinary", !!cloudinaryUrl, async () => {
    const storage = createStorage({ cloudinaryUrl, storageDir: "" });
    const key = `check/${Date.now()}.txt`;
    await storage.save(key, Buffer.from("job-agent check"));
    try {
      if ((await storage.read(key)).toString() !== "job-agent check") throw new Error("The downloaded file was different.");
    } finally {
      await storage.remove(key);
    }
    return "Uploaded, downloaded and deleted a test file.";
  }),
]);
