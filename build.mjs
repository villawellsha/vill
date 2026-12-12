// Builds the static site into dist/. Uses the committed images/ folder when present;
// otherwise downloads the original photos from the live Villa Wellsha site and optimizes them.
import { mkdir, copyFile, readdir, writeFile, access } from "node:fs/promises";

const OUT = "dist";
const SUPA = "https://sbcdvojibvfvqwvuypzr.supabase.co/storage/v1/object/public/media/site/";
const SITE = "https://villa-wellsha.vercel.app/photos/";
// The hero source is a phone screenshot; crop takes out just the photo.
const IMAGES = {
  hero: { src: SUPA + "hero-eb64efbe.png", width: 1400, crop: { left: 56, top: 1106, width: 1180, height: 778 } },
  evening: { src: SUPA + "heroEvening-fcb99a2a.jpg", width: 1000 },
  longtable: { src: SUPA + "longTable-ff3a03a7.jpg", width: 1000 },
  lounge: { src: SUPA + "lounge-ca4cb1eb.jpg", width: 900 },
  meeting: { src: SUPA + "meeting-735166ea.jpg", width: 900 },
  pool: { src: SITE + "garden-pool.jpg", width: 1000 },
  bedroom: { src: SITE + "bedroom.jpg", width: 900 },
  nook: { src: SITE + "reading-nook.jpg", width: 900 },
  ensuite: { src: SITE + "ensuite.jpg", width: 800 },
  kitchen: { src: SITE + "kitchen.jpg", width: 900 },
  doors: { src: SUPA + "poolSunset-97cd0d85.jpg", width: 900 },
};

const exists = (p) => access(p).then(() => true, () => false);

await mkdir(`${OUT}/images`, { recursive: true });
await copyFile("index.html", `${OUT}/index.html`);

if (await exists("images/hero.webp")) {
  for (const f of await readdir("images")) await copyFile(`images/${f}`, `${OUT}/images/${f}`);
  console.log("Copied committed images.");
} else {
  const sharp = (await import("sharp")).default;
  for (const [name, { src, width, crop }] of Object.entries(IMAGES)) {
    const res = await fetch(src);
    if (!res.ok) throw new Error(`Download failed (${res.status}) for ${src}`);
    let img = sharp(Buffer.from(await res.arrayBuffer()));
    if (crop) img = img.extract(crop);
    const buf = await img.resize({ width, withoutEnlargement: true }).webp({ quality: 70 }).toBuffer();
    await writeFile(`${OUT}/images/${name}.webp`, buf);
    console.log(`${name}.webp ${Math.round(buf.length / 1024)} KB`);
  }
}
