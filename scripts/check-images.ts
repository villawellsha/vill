// npm run check:images -> fetches every image URL used by the seed and the
// site copy and fails unless each answers 200 with an image content type.
import { site } from "../content/site";
import { SEED_PRODUCTS } from "../lib/seed-data";

async function main() {
  const urls = new Set<string>([...SEED_PRODUCTS.flatMap((p) => p.images), ...(site.story ? [site.story.image] : []), ...site.gallery.map((g) => g.image)]);
  let bad = 0;
  for (const url of urls) {
    let verdict: string;
    try {
      const response = await fetch(url.replace("w=1200", "w=64"));
      const type = response.headers.get("content-type") ?? "";
      verdict = response.status === 200 && type.startsWith("image/") ? "ok" : `FAILED (${response.status} ${type})`;
    } catch (error) {
      verdict = `FAILED (${error instanceof Error ? error.message : "network error"})`;
    }
    if (verdict !== "ok") bad += 1;
    console.log(`${verdict}  ${url}`);
  }
  console.log(`${urls.size - bad} of ${urls.size} image URLs load.`);
  if (bad > 0) process.exit(1);
}
main();
