import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionButton } from "@/components/forms/action-button";
import { Facts } from "@/components/inventory/crumbs";
import { Card, Field, Loading, Notice, PageHeading, buttonClass, inputClass } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { RESERVATION_STATUS_LABELS } from "@/lib/bookings/constants";
import { checkInAction } from "@/lib/bookings/online-actions";
import { formatManilaDateTime, formatManilaDay } from "@/lib/dates";
import { dbMessage } from "@/lib/inventory/errors";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Check-in" };

/**
 * Rule 49: check a tenant in by booking code. Office staff, and a caretaker
 * for the properties they are assigned to; the database decides, and answers
 * "no booking has that code" for a booking of any other property.
 */
async function Lookup({ searchParams }: Pick<PageProps<"/admin/check-in">, "searchParams">) {
  await requireAccess("/admin/check-in");
  const typed = (await searchParams).code;
  const code = (typeof typed === "string" ? typed : "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 16);

  const form = (
    <Card>
      <form method="get" className="space-y-4">
        <Field label="Booking code" htmlFor="check-in-code" hint="Eight letters and numbers, from the tenant's booking. Capitals or small letters both work.">
          <input id="check-in-code" name="code" defaultValue={code} autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={16} className={`${inputClass} font-mono tracking-widest`} />
        </Field>
        <button type="submit" className={buttonClass("primary")}>
          Find the booking
        </button>
      </form>
    </Card>
  );
  if (code === "") return form;

  const supabase = await createClient();
  const { data: booking, error } = await supabase.rpc("check_in_lookup", { p_code: code });
  return (
    <div className="space-y-4">
      {form}
      {error || !booking ? (
        <Notice tone="error">{dbMessage(error ?? {}, "The booking could not be looked up. Try again.")}</Notice>
      ) : (
        <Card className="space-y-3">
          <h2 className="text-lg font-medium">Booking {booking.booking_code}</h2>
          <Facts
            rows={[
              ["Name", booking.name || "No name on record"],
              ["Place", booking.place ?? "A place no longer in the inventory"],
              ["Booking", RESERVATION_STATUS_LABELS[booking.status]],
              ...(booking.move_in ? ([["Move-in date", formatManilaDay(booking.move_in)]] as [string, string][]) : []),
              ...(booking.checked_in_at ? ([["Checked in", formatManilaDateTime(booking.checked_in_at)]] as [string, string][]) : []),
            ]}
          />
          {booking.ready ? (
            <>
              <Notice tone="ok">The lease is active and the charges due at move-in are paid. Check that the person is the one named above, then check them in.</Notice>
              <ActionButton action={checkInAction} hidden={{ code: booking.booking_code }} kind="primary" pendingLabel="Checking in…">
                Check in
              </ActionButton>
            </>
          ) : (
            <Notice tone={booking.checked_in_at ? "info" : "warn"}>{booking.problem}</Notice>
          )}
          {booking.checked_in_at && booking.inspection_id ? (
            <Link href={`/admin/checklists/${booking.inspection_id}`} className="inline-flex min-h-11 items-center text-brand underline underline-offset-2">
              Open the move-in checklist
            </Link>
          ) : null}
        </Card>
      )}
    </div>
  );
}

export default function CheckInPage({ searchParams }: PageProps<"/admin/check-in">) {
  return (
    <>
      <PageHeading title="Check-in" lead="Enter the tenant's booking code. Check-in opens once the lease is active and the charges due at move-in are paid." />
      <Suspense fallback={<Loading label="Looking up the booking…" />}>
        <Lookup searchParams={searchParams} />
      </Suspense>
    </>
  );
}
