// Everything that names the brand lives here. "Balay Lokal" is a placeholder
// until the owner supplies the real brand; nothing below is a real business.
export const brand = {
  name: "Balay Lokal",
  tagline: "Small-batch pantry and wellness from the islands",
  description:
    "Balay Lokal makes small-batch pantry staples, warm drinks and bath goods with ingredients grown in the Philippines.",
  /** Order codes look like BL-2612-0001. */
  orderPrefix: "BL",
  contact: {
    email: "hello@balaylokal.example",
    mobile: "0917 000 0000",
    hours: "Monday to Saturday, 9 AM to 6 PM",
  },
  social: [
    { label: "Instagram", handle: "@balaylokal", href: "https://www.instagram.com/" },
    { label: "Facebook", handle: "Balay Lokal", href: "https://www.facebook.com/" },
    { label: "TikTok", handle: "@balaylokal", href: "https://www.tiktok.com/" },
  ],
} as const;
