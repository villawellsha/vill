/**
 * The privacy notice page (SPEC §7, §11 item 14). The notice itself is the
 * operator's text, kept in the setting `business_privacy_notice`. This file
 * holds only the plain description of what the system keeps, which is true
 * of the software whoever runs it, and the splitting of the operator's text
 * into paragraphs. Pure, so it is tested without a browser.
 */
export type KeptItem = { when: string; what: string; who: string };

export const WHAT_IS_KEPT: readonly KeptItem[] = [
  { when: "When you create an account", what: "Your name, email address and, if you give it, your mobile number.", who: "You and the office staff." },
  { when: "When you ask about a place or book a viewing", what: "Your name, the mobile number or email address you give, and your message.", who: "The office staff, and the person who will show you the place." },
  { when: "When you apply or book", what: "Your move-in date, how many people will stay, your employer or school if you give it, and a photo or scan of an ID if you upload one.", who: "You and the office staff. An ID is kept in private storage and opened only through a link that lasts ten minutes." },
  { when: "While you rent", what: "Your lease, what you are charged and what you pay, proofs of payment you upload, receipts, requests, repair reports and their photos, the move-in and move-out checklists, and your deposit.", who: "You and the office staff. The caretaker of your building sees what the work needs: the checklists, keys, meters and repair reports of that building, not your payments or your ID." },
  { when: "When you pay online", what: "The amount, the date and the payment company's reference. Card details are typed on the payment company's own page and never reach this site.", who: "You and the office staff." },
  { when: "If you work here", what: "Your employee record, schedule, attendance, leave and documents; government numbers, bank details and pay are kept apart.", who: "You, your supervisor for attendance and leave, and the HR and payroll officers. Government numbers, bank details and pay are read by the HR and payroll officers only." },
];

export const ALWAYS_TRUE: readonly string[] = [
  "This site uses no analytics, advertising or tracking scripts.",
  "A record is kept of who changed what and when, so that mistakes can be traced.",
  "Messages about your application, booking, rent or work are shown in your account and, where email is set up, sent to your email address.",
];

/** The operator's text as paragraphs: a blank line starts a new one. Empty when nothing was supplied. */
export function noticeParagraphs(value: unknown): string[] {
  if (typeof value !== "string") return [];
  return value
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph !== "");
}
