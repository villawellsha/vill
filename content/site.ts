// Site copy for the placeholder brand. Edit here; it is not editable from the admin.
import { unsplash } from "@/lib/images";

export const site = {
  hero: {
    eyebrow: "Small-batch, from the islands",
    promise: "Made slowly. Sent fresh.",
    body: "Every jar, bag and bar is made in small batches and packed the week you order.",
  },
  story: {
    title: "A pantry that knows where it came from",
    paragraphs: [
      "Balay means home. We started with one idea: the best things in a Filipino kitchen are made by people who take their time, and they deserve to be easy to buy.",
      "So we work in small batches with growers and makers across the islands, pay them fairly, and send what they make straight to your door.",
    ],
    image: unsplash("1523348837708-15d4a09cfac2"),
    points: ["Small batches, made weekly", "Ingredients grown in the Philippines", "Nationwide delivery, cash on delivery or GCash"],
  },
  gallery: [
    { image: unsplash("1509042239860-f550ce710b93"), alt: "Coffee cups on a table set among plants" },
    { image: unsplash("1488459716781-31db52582fe9"), alt: "A market stall stacked with fresh produce" },
    { image: unsplash("1594631252845-29fc4cc8cde9"), alt: "A cup of tea beside an open book and candles" },
    { image: unsplash("1500382017468-9049fed747ef"), alt: "Sunrise over a field" },
    { image: unsplash("1529566652340-2c41a1eb6d93"), alt: "Bowls of fresh food and flowers seen from above" },
    { image: unsplash("1563822249366-3efb23b8e0c9"), alt: "Spoons of dried tea leaves and flowers" },
  ],
  shipping: [
    "We pack orders Monday to Saturday and hand them to the courier within two working days.",
    "Delivery usually takes 1 to 3 days within Metro Manila, 3 to 5 days in Luzon, and 5 to 8 days in Visayas and Mindanao.",
    "Pay with cash on delivery or GCash. We text you to confirm every order before it ships.",
  ],
  faqs: [
    { q: "How do I pay?", a: "Choose cash on delivery and pay the rider, or send the total by GCash at checkout and type in the reference number. There is no card payment yet." },
    { q: "How much is shipping?", a: "Shipping depends on where you are and is shown at checkout as soon as you choose your province. Orders over the free-shipping amount ship free anywhere in the Philippines." },
    { q: "When will my order arrive?", a: "Most Metro Manila orders arrive in 1 to 3 days, Luzon in 3 to 5 days, and Visayas and Mindanao in 5 to 8 days." },
    { q: "Can I change or cancel my order?", a: "Yes, until it has been delivered. Reply to our confirmation text or message us and we will sort it out." },
    { q: "Something arrived damaged. What now?", a: "Send us a photo within seven days and we will replace it or refund you." },
  ],
} as const;
