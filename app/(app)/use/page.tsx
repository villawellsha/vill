import { PageHeader } from "@/components/page-header";
import { BookingPrompts } from "@/components/suite/booking-prompts";
import { requireSession } from "@/lib/auth";
import { pickerBookings } from "@/lib/bookings";
import { formatDate, manilaToday } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { pickerItems } from "@/lib/items";
import { UseForm } from "./use-form";

export const metadata = { title: "Use" };

export default async function UsePage({ searchParams }: { searchParams: Promise<{ booking?: string }> }) {
  const actor = await requireSession();
  const db = await getDb();
  const [items, bookings, sp] = await Promise.all([pickerItems(db, "consumable"), pickerBookings(db, manilaToday()), searchParams]);
  // Bookings the booking system told us about, 3 days back to 7 days ahead (SPEC-07 6.2). Empty when that link is off.
  const options = bookings.map((b) => ({ code: b.code, label: [b.code, formatDate(b.date), b.start, b.package].filter(Boolean).join(" · ") + (b.status === "completed" ? " (finished)" : "") }));
  const asked = typeof sp.booking === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(sp.booking) ? sp.booking : "";
  return (
    <>
      <PageHeader title="Use" description="Supplies going out. Reusable items are never used: count them, or the owner adjusts them." />
      {/* Staff land here, so this is their home screen; the owner sees the same reminders on the dashboard. */}
      {actor.role === "staff" && <BookingPrompts db={db} />}
      <UseForm key={asked} items={items} bookings={options} initialRef={asked} />
    </>
  );
}
