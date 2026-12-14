// Generates the neutral placeholder photos in public/photos.
// Run with: npm run photos
// Real photos replace these files one by one, keeping the same file names.

import sharp from "sharp";
import { mkdir } from "node:fs/promises";
import path from "node:path";

const OUT = path.join(process.cwd(), "public", "photos");

// Warm, quiet tone pairs, cycled so neighbouring placeholders differ a little.
const TONES = [
  ["#e9dfd0", "#c9b59b", "#b08a6a"],
  ["#e6ddcf", "#bfb39c", "#8f9a83"],
  ["#efe4d3", "#d4bda0", "#c08b63"],
  ["#e2dccf", "#b9b3a0", "#7f8f86"],
];
const INK = "#3b332b";

const PHOTOS = [
  ["hero", 2000, 1400, "The villa"],
  ["welcome", 1200, 1400, "Welcome to the villa"],
  ["package-fra", 1200, 900, "Function Room A"],
  ["package-frb", 1200, 900, "Function Room B"],
  ["package-corp", 1200, 900, "Corporate Day Meeting"],
  ["package-stay2", 1200, 900, "Staycation, 2 rooms"],
  ["package-stay1", 1200, 900, "Staycation, 1 room"],
  ["package-room", 1200, 900, "Overnight Room"],
  ["gallery-lounge", 1200, 900, "Lounge / Living Hall"],
  ["gallery-long-hall", 1200, 900, "Long Hall + Veranda Dining"],
  ["gallery-room", 1200, 900, "Guest room"],
  ["gallery-pool", 1200, 900, "Pool"],
  ["gallery-courtyard", 1200, 900, "Courtyard"],
  ["gallery-kitchen", 1200, 900, "Kitchen"],
];

function svg(w, h, label, [a, b, c]) {
  const u = Math.min(w, h) / 100; // one unit = 1% of the short side
  // Three soft arches standing on a floor line: a stand-in for a real photo.
  const arch = (cx, width, height, fill, opacity) => {
    const x = cx - width / 2;
    const base = h * 0.78;
    const r = width / 2;
    return `<path d="M${x} ${base} V${base - height + r} A${r} ${r} 0 0 1 ${x + width} ${base - height + r} V${base} Z" fill="${fill}" fill-opacity="${opacity}"/>`;
  };
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="0.6" y2="1">
      <stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/>
    </linearGradient>
    <radialGradient id="r" cx="0.75" cy="0.2" r="0.8">
      <stop offset="0" stop-color="#fff8ea" stop-opacity="0.7"/>
      <stop offset="1" stop-color="#fff8ea" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="f" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${INK}" stop-opacity="0.18"/>
      <stop offset="1" stop-color="${INK}" stop-opacity="0.38"/>
    </linearGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#g)"/>
  <rect width="${w}" height="${h}" fill="url(#r)"/>
  ${arch(w * 0.24, w * 0.2, h * 0.5, c, 0.35)}
  ${arch(w * 0.5, w * 0.24, h * 0.6, c, 0.5)}
  ${arch(w * 0.76, w * 0.2, h * 0.5, c, 0.35)}
  <rect y="${h * 0.78}" width="${w}" height="${h * 0.22}" fill="url(#f)"/>
  <text x="${u * 5}" y="${h - u * 9.5}" font-family="DejaVu Sans, sans-serif" font-size="${u * 1.8}" letter-spacing="${u * 0.4}" fill="#ffffff" fill-opacity="0.85">PHOTO TO COME</text>
  <text x="${u * 5}" y="${h - u * 5}" font-family="DejaVu Serif, serif" font-size="${u * 3.2}" fill="#ffffff">${label.replace(/&/g, "&amp;")}</text>
</svg>`;
}

await mkdir(OUT, { recursive: true });
let i = 0;
for (const [name, w, h, label] of PHOTOS) {
  await sharp(Buffer.from(svg(w, h, label, TONES[i++ % TONES.length])))
    .jpeg({ quality: 78, mozjpeg: true })
    .toFile(path.join(OUT, `${name}.jpg`));
}
console.log(`Wrote ${PHOTOS.length} placeholders to public/photos`);
