// Generates the placeholder photos in public/photos.
// Run with: node scripts/make-placeholders.mjs
// Real photos replace these files one by one, keeping the same file names.

import sharp from "sharp";
import { mkdir } from "node:fs/promises";
import path from "node:path";

const OUT = path.join(process.cwd(), "public", "photos");

// Soft gradient pairs, cycled so neighbouring placeholders differ a little.
const TONES = [
  ["#e7e2d9", "#cfc6b6"],
  ["#e3ddd3", "#c9bfae"],
  ["#ebe6de", "#d6cdbf"],
  ["#dfd9ce", "#c4baa9"],
];
const INK = "#57504a";

const PHOTOS = [
  ["hero", 2400, 1600, "Wide photo of the venue set for a celebration"],
  ["service-birthdays", 1200, 900, "A birthday party"],
  ["service-baptisms", 1200, 900, "A baptism reception"],
  ["service-weddings", 1200, 900, "A wedding reception"],
  ["service-reunions", 1200, 900, "A family reunion"],
  ["service-company", 1200, 900, "A company meeting"],
  ["service-stay", 1200, 900, "The overnight stay"],
  ["about", 1200, 1500, "Portrait of the host"],
  ["gallery-01", 1600, 1200, "Wellsha from the street"],
  ["gallery-02", 1600, 1200, "The entrance"],
  ["gallery-03", 1600, 1200, "The main event space"],
  ["gallery-04", 1600, 1200, "Tables set for a celebration"],
  ["gallery-05", 1600, 1200, "Set up for a meeting"],
  ["gallery-06", 1600, 1200, "The dining area"],
  ["gallery-07", 1600, 1200, "The sleeping area"],
  ["gallery-08", 1600, 1200, "The living area"],
  ["gallery-09", 1600, 1200, "Wellsha in the evening"],
];

function svg(w, h, label, [a, b]) {
  const u = Math.min(w, h) / 100; // one unit = 1% of the short side
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/>
    </linearGradient>
    <radialGradient id="r" cx="0.3" cy="0.25" r="0.9">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.55"/>
      <stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#g)"/>
  <rect width="${w}" height="${h}" fill="url(#r)"/>
  <rect x="${u * 4}" y="${u * 4}" width="${w - u * 8}" height="${h - u * 8}" fill="none" stroke="${INK}" stroke-opacity="0.18" stroke-width="${u * 0.15}"/>
  <text x="${w / 2}" y="${h / 2 - u * 1.5}" text-anchor="middle" font-family="Inter, DejaVu Sans, sans-serif" font-size="${u * 2.1}" letter-spacing="${u * 0.5}" fill="${INK}" fill-opacity="0.7">PHOTO TO COME</text>
  <text x="${w / 2}" y="${h / 2 + u * 3.5}" text-anchor="middle" font-family="Inter, DejaVu Sans, sans-serif" font-size="${u * 3.2}" fill="${INK}">${label}</text>
</svg>`;
}

await mkdir(OUT, { recursive: true });
let i = 0;
for (const [name, w, h, label] of PHOTOS) {
  await sharp(Buffer.from(svg(w, h, label, TONES[i++ % TONES.length])))
    .jpeg({ quality: 82, mozjpeg: true })
    .toFile(path.join(OUT, `${name}.jpg`));
}
console.log(`Wrote ${PHOTOS.length} placeholders to public/photos`);
