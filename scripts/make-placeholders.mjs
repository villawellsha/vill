// Generates the neutral placeholder images under public/images.
// Run: node scripts/make-placeholders.mjs
import fs from "node:fs";
import path from "node:path";

const dir = path.join(process.cwd(), "public", "images");
fs.mkdirSync(dir, { recursive: true });

function svg(w, h, title, hint) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${title}">
  <rect width="${w}" height="${h}" fill="#d9d5cd"/>
  <path d="M0 ${h} L${w * 0.3} ${h * 0.55} L${w * 0.5} ${h * 0.78} L${w * 0.72} ${h * 0.45} L${w} ${h * 0.8} L${w} ${h} Z" fill="#c8c3b9"/>
  <circle cx="${w * 0.8}" cy="${h * 0.24}" r="${h * 0.07}" fill="#c8c3b9"/>
  <text x="50%" y="46%" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="${Math.round(h / 14)}" font-weight="700" fill="#6f6a60">PLACEHOLDER</text>
  <text x="50%" y="${46 + 8}%" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="${Math.round(h / 24)}" fill="#6f6a60">${title}</text>
  <text x="50%" y="${46 + 14}%" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="${Math.round(h / 32)}" fill="#857f74">${hint}</text>
</svg>
`;
}

const files = {
  "hero-placeholder.svg": [1920, 1080, "Hero photo", "Supply: wide shot of the villa at its best"],
  "package-day-event-placeholder.svg": [1200, 800, "Day Event photo", "Supply: daytime event set-up"],
  "package-evening-event-placeholder.svg": [1200, 800, "Evening Event photo", "Supply: venue lit at night"],
  "package-whole-day-event-placeholder.svg": [1200, 800, "Whole-Day Event photo", "Supply: full event set-up"],
  "package-overnight-stay-placeholder.svg": [1200, 800, "Overnight Stay photo", "Supply: bedroom or living area"],
  "package-corporate-half-day-placeholder.svg": [1200, 800, "Corporate Half-Day photo", "Supply: meeting set-up"],
};
for (let i = 1; i <= 12; i++) {
  const n = String(i).padStart(2, "0");
  files[`gallery-${n}-placeholder.svg`] = [1200, 900, `Gallery photo ${i}`, "Supply: a real photo of the villa"];
}
for (const [name, [w, h, title, hint]] of Object.entries(files)) {
  fs.writeFileSync(path.join(dir, name), svg(w, h, title, hint));
}
console.log(`Wrote ${Object.keys(files).length} placeholders to public/images`);
