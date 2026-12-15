// Fictional demo catalogue. Nothing here describes a real business, product or
// customer, and in particular nothing here is a product of Villa Wellsha: the
// names, prices and photos are invented so that a local install has something
// to look at. `npm run seed` refuses a hosted database unless ALLOW_REMOTE_RESET=1,
// and the storefront shows a "Demo data" notice while this catalogue is loaded.
import { unsplash } from "./images";

export type SeedProduct = {
  slug: string;
  name: string;
  category: string;
  description: string;
  details: string;
  howToUse: string;
  price: number;
  compareAt?: number;
  images: string[];
  featured?: boolean;
  hero?: boolean;
  variants: { name: string; sku: string; stock: number }[];
};

export const CATEGORIES = ["Pantry", "Sips", "Bath & Body"] as const;

export const SEED_PRODUCTS: SeedProduct[] = [
  {
    slug: "wild-forest-honey",
    name: "Wild Forest Honey",
    category: "Pantry",
    description:
      "Raw, unfiltered honey gathered by hand from upland forest hives. Dark, floral and a little smoky, with nothing added and nothing taken out.",
    details:
      "100% raw wild honey. Unheated and unfiltered, so it may crystallise in cool weather: that is natural.\nHarvested in small lots; colour and flavour shift with the season.\nPacked in a reusable glass jar.",
    howToUse:
      "Stir into warm (not boiling) water with calamansi, drizzle over kesong puti or fresh fruit, or use in place of sugar in marinades.\nIf it crystallises, stand the jar in warm water for a few minutes.\nNot for children under one year old.",
    price: 450,
    compareAt: 520,
    images: [unsplash("1558642452-9d2a7deb7f62"), unsplash("1471943311424-646960669fbc")],
    featured: true,
    hero: true,
    variants: [
      { name: "250 g jar", sku: "BL-HNY-250", stock: 38 },
      { name: "500 g jar", sku: "BL-HNY-500", stock: 21 },
    ],
  },
  {
    slug: "cold-pressed-coconut-oil",
    name: "Cold-Pressed Coconut Oil",
    category: "Pantry",
    description:
      "Virgin coconut oil pressed from fresh coconut meat within hours of cracking. Clean taste, light aroma, and steady enough for everyday cooking.",
    details: "Single ingredient: fresh coconut.\nCold-pressed, never bleached or deodorised.\nTurns solid below about 24°C and melts again with no loss of quality.",
    howToUse: "Use for sautéing and baking, stir a spoonful into rice as it cooks, or blend into coffee.\nStore away from direct sunlight.",
    price: 380,
    images: [unsplash("1580984969071-a8da5656c2fb"), unsplash("1466637574441-749b8f19452f")],
    variants: [
      { name: "250 ml", sku: "BL-VCO-250", stock: 30 },
      { name: "500 ml", sku: "BL-VCO-500", stock: 16 },
    ],
  },
  {
    slug: "sun-dried-sea-salt",
    name: "Sun-Dried Sea Salt",
    category: "Pantry",
    description: "Coarse, mineral-rich sea salt dried slowly under the sun in clay-lined beds. Crunchy flakes that finish a dish instead of just salting it.",
    details: "Sea salt only: no anti-caking agents.\nNaturally moist flakes; keep the pouch sealed.",
    howToUse: "Pinch over grilled fish, ripe tomatoes, eggs or dark chocolate just before serving.\nCrush between your fingers for a finer grain.",
    price: 220,
    images: [unsplash("1518110925495-5fe2fda0442c"), unsplash("1506368249639-73a05d6f6488")],
    variants: [
      { name: "150 g pouch", sku: "BL-SLT-150", stock: 26 },
      { name: "250 g jar", sku: "BL-SLT-250", stock: 4 },
    ],
  },
  {
    slug: "adobo-spice-blend",
    name: "Adobo Spice Blend",
    category: "Pantry",
    description: "Cracked black pepper, bay leaf, toasted garlic and a hint of annatto, ground in small batches so a weeknight adobo tastes like a Sunday one.",
    details: "Black pepper, garlic, bay leaf, annatto, sea salt.\nNo MSG, no fillers.\nEach tin seasons about ten servings.",
    howToUse: "Use one tablespoon for every half kilo of chicken or pork, with vinegar and soy sauce.\nAlso good rubbed on grilled liempo or tossed with roasted vegetables.",
    price: 195,
    compareAt: 240,
    images: [unsplash("1596040033229-a9821ebd058d"), unsplash("1509358271058-acd22cc93898")],
    variants: [
      { name: "Classic", sku: "BL-ADB-CLS", stock: 44 },
      { name: "Spicy", sku: "BL-ADB-SPC", stock: 19 },
    ],
  },
  {
    slug: "tablea-tsokolate",
    name: "Tablea Tsokolate",
    category: "Sips",
    description: "Stone-ground cacao tablets for thick, old-fashioned hot chocolate. Roasted, ground and pressed in small batches from single-farm beans.",
    details: "Roasted cacao nibs; the muscovado version adds unrefined cane sugar.\nTen tablets per pack, enough for about ten cups.\nNo milk solids, no emulsifiers.",
    howToUse: "Melt one tablet in a cup of hot water or milk over low heat, whisking until frothy.\nSweeten to taste. For champorado, add two tablets to the pot as the rice softens.",
    price: 320,
    images: [unsplash("1511381939415-e44015466834"), unsplash("1517578239113-b03992dcdd25"), unsplash("1606312619070-d48b4c652a52")],
    featured: true,
    variants: [
      { name: "Pure cacao", sku: "BL-TBL-PUR", stock: 3 },
      { name: "With muscovado", sku: "BL-TBL-MUS", stock: 27 },
    ],
  },
  {
    slug: "barako-coffee",
    name: "Barako Coffee",
    category: "Sips",
    description: "Bold liberica beans, medium-dark roasted every week. Big aroma, a little jackfruit sweetness, and a finish that stands up to milk.",
    details: "100% liberica (barako).\nRoasted weekly in small batches; roast date on every bag.\n250 g resealable bag.",
    howToUse: "Brew 15 g of coffee for every 250 ml of water just off the boil.\nGround coffee suits a drip brewer or French press. Keep the bag sealed and use within a month of opening.",
    price: 480,
    images: [unsplash("1559056199-641a0ac8b55e"), unsplash("1447933601403-0c6688de566e"), unsplash("1514432324607-a09d9b4aefdd")],
    featured: true,
    variants: [
      { name: "Whole bean", sku: "BL-BRK-WHL", stock: 24 },
      { name: "Ground", sku: "BL-BRK-GRD", stock: 18 },
    ],
  },
  {
    slug: "salabat-ginger-tea",
    name: "Salabat Ginger Tea",
    category: "Sips",
    description: "Sun-dried native ginger and lemongrass, cut for steeping. Warming, bright, and the first thing to reach for on a rainy afternoon.",
    details: "Dried ginger, lemongrass, a little turmeric.\nCaffeine-free.\nAbout twenty cups per pouch.",
    howToUse: "Steep one heaped teaspoon in a cup of freshly boiled water for five minutes.\nAdd honey and calamansi to taste. Lovely iced, too.",
    price: 260,
    images: [unsplash("1576092768241-dec231879fc3"), unsplash("1564890369478-c89ca6d9cde9"), unsplash("1615485500704-8e990f9900f7")],
    variants: [
      { name: "Loose leaf, 80 g", sku: "BL-SLB-LSE", stock: 33 },
      { name: "15 tea bags", sku: "BL-SLB-BAG", stock: 5 },
    ],
  },
  {
    slug: "calamansi-honey-concentrate",
    name: "Calamansi Honey Concentrate",
    category: "Sips",
    description: "Fresh-squeezed calamansi and wild honey, bottled the same day. One part concentrate, four parts water, plenty of ice.",
    details: "Calamansi juice, wild honey, water.\nNo artificial flavour or colour.\nKeep chilled after opening and finish within two weeks.",
    howToUse: "Mix one part concentrate with four parts cold or sparkling water.\nShake the bottle first: the pulp settles.",
    price: 290,
    images: [unsplash("1556679343-c7306c1976bc"), unsplash("1563227812-0ea4c22e6cc8")],
    variants: [{ name: "Standard", sku: "BL-CLM-500", stock: 22 }],
  },
  {
    slug: "coconut-milk-soap",
    name: "Coconut Milk Soap",
    category: "Bath & Body",
    description: "A creamy cold-process bar made with fresh coconut milk and cured for six weeks. Gentle lather, no tight after-feel.",
    details: "Saponified coconut and palm kernel oils, coconut milk, essential oils.\nNo synthetic fragrance or colourant.\nEach bar is hand-cut, about 120 g.",
    howToUse: "Lather with warm water and rinse.\nKeep the bar on a draining dish between uses and it will last much longer.",
    price: 180,
    images: [unsplash("1607006344380-b6775a0824a7"), unsplash("1600857544200-b2f666a9a2ec"), unsplash("1584305574647-0cc949a2bb9f")],
    featured: true,
    variants: [
      { name: "Lavender", sku: "BL-SOP-LAV", stock: 40 },
      { name: "Oatmeal", sku: "BL-SOP-OAT", stock: 0 },
      { name: "Unscented", sku: "BL-SOP-UNS", stock: 25 },
    ],
  },
  {
    slug: "elemi-body-oil",
    name: "Elemi Body Oil",
    category: "Bath & Body",
    description: "A light, fast-sinking body oil of virgin coconut and pili, scented with elemi resin. For skin straight out of the shower.",
    details: "Virgin coconut oil, pili nut oil, elemi essential oil.\n100 ml amber glass bottle with dropper.\nPatch-test first if your skin is sensitive.",
    howToUse: "Warm a few drops between your palms and press into damp skin.\nA little goes a long way.",
    price: 650,
    compareAt: 750,
    images: [unsplash("1608571423902-eed4a5ad8108"), unsplash("1617897903246-719242758050")],
    variants: [{ name: "Standard", sku: "BL-OIL-100", stock: 14 }],
  },
  {
    slug: "sampaguita-soy-candle",
    name: "Sampaguita Soy Candle",
    category: "Bath & Body",
    description: "Hand-poured soy wax with the soft, green scent of sampaguita at dusk. Burns clean for about forty hours.",
    details: "Soy wax, cotton wick, fragrance and essential oil blend.\nPoured in small batches; this one sells out between pours.\n200 g glass vessel.",
    howToUse: "On the first burn, let the wax melt to the edge of the glass.\nTrim the wick to half a centimetre before each use and never leave a candle unattended.",
    price: 550,
    images: [unsplash("1602874801007-bd458bb1b8b6"), unsplash("1605651202774-7d573fd3f12d"), unsplash("1603006905003-be475563bc59")],
    variants: [
      { name: "200 g", sku: "BL-CND-200", stock: 0 },
      { name: "Travel tin", sku: "BL-CND-TIN", stock: 0 },
    ],
  },
  {
    slug: "coconut-body-lotion",
    name: "Coconut Body Lotion",
    category: "Bath & Body",
    description: "An everyday lotion with coconut milk and aloe that absorbs quickly in humid weather and leaves no sticky film.",
    details: "Water, virgin coconut oil, coconut milk, aloe vera, plant-based emulsifier.\n250 ml pump bottle.\nNo parabens or mineral oil.",
    howToUse: "Smooth over arms, legs and hands whenever skin feels dry.\nFor external use only.",
    price: 420,
    images: [unsplash("1540555700478-4be289fbecef"), unsplash("1611073615830-9f76902c10fe")],
    variants: [
      { name: "Unscented", sku: "BL-LOT-UNS", stock: 17 },
      { name: "Pandan", sku: "BL-LOT-PAN", stock: 12 },
    ],
  },
];

export type SeedOrder = {
  daysAgo: number;
  hour: number;
  name: string;
  mobile: string;
  province: string; // slug from content/ph/provinces.json
  city: string;
  address: string;
  notes?: string;
  payment: "cod" | "gcash";
  gcashRef?: string;
  items: [sku: string, qty: number][];
  /** Actions applied after placing, in order. */
  then: ("confirm" | "ship" | "deliver" | "cancel")[];
  adminNotes?: string;
};

// 15 past orders, oldest first: every status, both payment methods, all three
// region groups, some above and some below the free-shipping threshold.
export const SEED_ORDERS: SeedOrder[] = [
  { daysAgo: 29, hour: 2, name: "Maria Santos", mobile: "09171230001", province: "metro-manila", city: "Quezon City", address: "12 Maginhawa St, Teachers Village", payment: "gcash", gcashRef: "7012345678901", items: [["BL-HNY-250", 2], ["BL-BRK-WHL", 1]], then: ["confirm", "ship", "deliver"] },
  { daysAgo: 27, hour: 5, name: "Jose Ramirez", mobile: "09181230002", province: "cebu", city: "Cebu City", address: "45 Gorordo Ave, Lahug", notes: "Leave with the guard if I am out.", payment: "cod", items: [["BL-TBL-MUS", 2], ["BL-SLB-LSE", 1]], then: ["confirm", "ship", "deliver"] },
  { daysAgo: 25, hour: 9, name: "Angelica Cruz", mobile: "09191230003", province: "laguna", city: "Santa Rosa City", address: "Blk 8 Lot 3, Sampaguita St, Brgy. Tagapo", payment: "gcash", gcashRef: "7023456789012", items: [["BL-OIL-100", 2], ["BL-SOP-LAV", 2]], then: ["confirm", "ship", "deliver"] },
  { daysAgo: 22, hour: 3, name: "Paolo Mendoza", mobile: "09201230004", province: "metro-manila", city: "Makati City", address: "Unit 14B, 88 Dela Rosa St, Legazpi Village", payment: "cod", items: [["BL-ADB-CLS", 1], ["BL-SLT-150", 1]], then: ["confirm", "ship", "deliver"] },
  { daysAgo: 20, hour: 11, name: "Liza Villanueva", mobile: "09211230005", province: "davao-del-sur", city: "Davao City", address: "27 Tulip Drive, Matina", payment: "gcash", gcashRef: "7034567890123", items: [["BL-BRK-GRD", 2], ["BL-TBL-MUS", 2]], then: ["confirm", "ship", "deliver"] },
  { daysAgo: 17, hour: 6, name: "Ramon Bautista", mobile: "09221230006", province: "pampanga", city: "Angeles City", address: "310 Santo Rosario St", payment: "cod", items: [["BL-VCO-500", 1]], then: ["cancel"], adminNotes: "Customer asked to cancel by text: ordered the wrong size." },
  { daysAgo: 14, hour: 4, name: "Kristine Dela Cruz", mobile: "09231230007", province: "metro-manila", city: "Pasig City", address: "5 Emerald Ave, Ortigas Center", payment: "gcash", gcashRef: "7045678901234", items: [["BL-HNY-500", 3], ["BL-CLM-500", 1]], then: ["confirm", "ship", "deliver"] },
  { daysAgo: 11, hour: 8, name: "Mark Reyes", mobile: "09271230008", province: "iloilo", city: "Iloilo City", address: "19 Luna St, La Paz", payment: "cod", items: [["BL-SOP-UNS", 3]], then: ["confirm", "ship"] },
  { daysAgo: 9, hour: 2, name: "Bianca Lim", mobile: "09281230009", province: "batangas", city: "Lipa City", address: "64 P. Torres St", payment: "gcash", gcashRef: "7056789012345", items: [["BL-LOT-PAN", 2], ["BL-SLB-BAG", 1], ["BL-ADB-SPC", 2]], then: ["confirm", "ship"] },
  { daysAgo: 6, hour: 10, name: "Daniel Garcia", mobile: "09291230010", province: "metro-manila", city: "Taguig City", address: "Tower 2, 26th St, Bonifacio Global City", notes: "Call on arrival.", payment: "cod", items: [["BL-BRK-WHL", 1], ["BL-TBL-PUR", 1]], then: ["confirm", "ship"] },
  { daysAgo: 4, hour: 7, name: "Hannah Aquino", mobile: "09301230011", province: "negros-occidental", city: "Bacolod City", address: "8 Lacson St, Mandalagan", payment: "gcash", gcashRef: "7067890123456", items: [["BL-OIL-100", 1], ["BL-HNY-250", 2]], then: ["confirm"] },
  { daysAgo: 3, hour: 5, name: "Carlo Navarro", mobile: "09391230012", province: "bulacan", city: "Malolos City", address: "221 Paseo del Congreso", payment: "gcash", gcashRef: "7078901234567", items: [["BL-CND-200", 1]], then: ["cancel"], adminNotes: "GCash reference did not match any payment. Cancelled after two texts." },
  { daysAgo: 2, hour: 12, name: "Teresa Ong", mobile: "09451230013", province: "metro-manila", city: "Manila", address: "730 Ongpin St, Binondo", payment: "cod", items: [["BL-SLT-250", 1], ["BL-ADB-CLS", 2], ["BL-VCO-250", 1]], then: ["confirm"] },
  { daysAgo: 1, hour: 9, name: "Miguel Torres", mobile: "09561230014", province: "misamis-oriental", city: "Cagayan De Oro City", address: "15 Corrales Ave", payment: "cod", items: [["BL-BRK-GRD", 3], ["BL-SLB-LSE", 1]], then: [] },
  { daysAgo: 0, hour: 0, name: "Sofia Castillo", mobile: "09661230015", province: "cavite", city: "Imus City", address: "Blk 2 Lot 11, Narra St, Anabu", payment: "gcash", gcashRef: "7089012345678", items: [["BL-SOP-LAV", 2], ["BL-LOT-UNS", 1]], then: [] },
];
