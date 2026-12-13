// Content checks, run as the last step of `npm run check` (after the build).
//
// Fails when:
//   1. the built page contains TODO, "Lorem", or a placeholder phone number;
//   2. a testimonial in content/site.ts is flagged as a sample.

import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { site } from "../content/site.ts";

const problems = [];

// 1. Sample testimonials must never ship.
site.testimonials.forEach((t, i) => {
  if (t.sample) problems.push(`content/site.ts: testimonial ${i + 1} ("${t.name}") is flagged as a sample.`);
});

// 2. Scan everything the build prerendered: the HTML and the data sent with it.
const FORBIDDEN = [
  [/\bTODO\b/, "TODO"],
  [/lorem/i, "Lorem"],
  // Placeholder phone numbers: runs of one digit, counting runs, 555 numbers.
  [/\b0?9(\d)\1{8}\b/, "a placeholder phone number"],
  [/\b09[\s-]?12[\s-]?345[\s-]?6789\b/, "a placeholder phone number"],
  [/\b09\d{2}[\s-]?123[\s-]?4567\b/, "a placeholder phone number"],
  [/\b0000[\s-]?000[\s-]?0000\b/, "a placeholder phone number"],
  [/\(?\b555\)?[\s-]\d{3}[\s-]?\d{4}\b/, "a placeholder phone number"],
];

const appDir = path.join(process.cwd(), ".next", "server", "app");
let files = [];
try {
  files = (await readdir(appDir, { recursive: true })).filter((f) => /\.(html|rsc)$/.test(f));
} catch {
  problems.push("No build found. Run `npm run build` first (or use `npm run check`).");
}

for (const file of files) {
  const raw = await readFile(path.join(appDir, file), "utf8");
  // Look at what a visitor can read or a crawler can index, not at script code.
  const text = raw.replace(/<script(?![^>]*application\/ld\+json)[^>]*src=[^>]*><\/script>/g, "");
  for (const [pattern, label] of FORBIDDEN) {
    const match = text.match(pattern);
    if (match) {
      const at = Math.max(0, match.index - 60);
      const context = text.slice(at, match.index + 60).replace(/\s+/g, " ");
      problems.push(`${file}: contains ${label} near "…${context}…"`);
    }
  }
}

if (problems.length > 0) {
  console.error("\nContent check failed:\n" + problems.map((p) => `  ✗ ${p}`).join("\n") + "\n");
  process.exit(1);
}
console.log(`Content check passed (${files.length} built files scanned, ${site.testimonials.length} testimonials).`);
