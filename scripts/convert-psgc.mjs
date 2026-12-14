// One-off converter: turns the PSGC tables shipped by the npm package
// @jobuntux/psgc (data/2025-2Q) into the static files under content/ph/.
// Usage: node scripts/convert-psgc.mjs <path to the package's data/2025-2Q folder>
// The package is NOT a dependency of this app; the output is committed.
import fs from "node:fs";
import path from "node:path";

const src = process.argv[2];
if (!src) throw new Error("Pass the path to @jobuntux/psgc/data/2025-2Q");
const read = (f) => JSON.parse(fs.readFileSync(path.join(src, f), "utf8"));
const provinces = read("provinces.json");
const munCities = read("muncities.json");

// PSGC lists highly urbanised cities beside the provinces. Customers look for
// them under the province they sit in, so each is filed there by hand.
const HUC_HOME = {
  "City of Angeles": "Pampanga",
  "City of Bacolod": "Negros Occidental",
  "City of Baguio": "Benguet",
  "City of Butuan": "Agusan del Norte",
  "City of Cagayan De Oro": "Misamis Oriental",
  "City of Cebu": "Cebu",
  "City of Davao": "Davao del Sur",
  "City of General Santos": "South Cotabato",
  "City of Iligan": "Lanao del Norte",
  "City of Iloilo": "Iloilo",
  "City of Lapu-Lapu": "Cebu",
  "City of Lucena": "Quezon",
  "City of Mandaue": "Cebu",
  "City of Olongapo": "Zambales",
  "City of Puerto Princesa": "Palawan",
  "City of Tacloban": "Leyte",
  "City of Zamboanga": "Zamboanga del Sur",
};
// Rows with no province row of their own.
const ORPHAN_HOME = {
  "09:901": "Basilan", // City of Isabela
  "19:999": "Cotabato", // BARMM Special Geographic Area municipalities
};
const METRO = "Metro Manila";
const clean = (s) => s.replace(/\s+/g, " ").trim();
const slugify = (s) => clean(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** "City of Cebu" -> "Cebu City", the way people write their address. */
function displayName(raw) {
  const name = clean(raw);
  if (name === "City of Manila") return "Manila";
  const m = name.match(/^City of (.+)$/);
  if (!m) return name;
  return /city$/i.test(m[1]) ? m[1] : `${m[1]} City`;
}

const byProvince = new Map();
const add = (province, city) => {
  if (!byProvince.has(province)) byProvince.set(province, new Set());
  byProvince.get(province).add(city);
};

const provinceRow = new Map(provinces.map((p) => [`${p.regCode}:${p.provCode}`, p]));
for (const p of provinces) if (!p.cityClass) byProvince.set(clean(p.provName), new Set());

for (const row of munCities) {
  const key = `${row.regCode}:${row.provCode}`;
  const province = provinceRow.get(key);
  if (row.regCode === "13") {
    // NCR: 16 cities and Pateros. Manila's districts (Tondo, Binondo, ...) are
    // listed as sub-municipalities; they are part of the City of Manila.
    if (province && clean(province.provName) === "City of Manila" && clean(row.munCityName) !== "City of Manila") continue;
    add(METRO, displayName(row.munCityName));
  } else if (!province) {
    const home = ORPHAN_HOME[key];
    if (!home) throw new Error(`No home for ${row.munCityName} (${key})`);
    add(home, displayName(row.munCityName));
  } else if (province.cityClass) {
    const home = HUC_HOME[clean(province.provName)];
    if (!home) throw new Error(`No province chosen for ${province.provName}`);
    add(home, displayName(row.munCityName));
  } else {
    add(clean(province.provName), displayName(row.munCityName));
  }
}

const out = path.join(process.cwd(), "content", "ph");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, "cities"), { recursive: true });
const collator = new Intl.Collator("en");
const names = [...byProvince.keys()].sort((a, b) => (a === METRO ? -1 : b === METRO ? 1 : collator.compare(a, b)));
const list = names.map((name) => ({ slug: slugify(name), name }));
if (new Set(list.map((p) => p.slug)).size !== list.length) throw new Error("Duplicate province slug");
fs.writeFileSync(path.join(out, "provinces.json"), JSON.stringify(list, null, 1) + "\n");
let total = 0;
for (const p of list) {
  const cities = [...byProvince.get(p.name)].sort(collator.compare);
  if (cities.length === 0) throw new Error(`${p.name} has no cities`);
  total += cities.length;
  fs.writeFileSync(path.join(out, "cities", `${p.slug}.json`), JSON.stringify(cities) + "\n");
}
console.log(`${list.length} provinces (including Metro Manila), ${total} cities and municipalities`);
