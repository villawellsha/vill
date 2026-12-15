import { requireAccess } from "@/lib/auth";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageTitle } from "@/components/admin-ui";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { getDb } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { saveSettingsAction } from "../packages/actions";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  await requireAccess("owner");
  const s = await getSettings(await getDb());
  return (
    <>
      <PageTitle title="Settings" />
      <ActionForm action={saveSettingsAction} className="grid max-w-4xl gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>GCash</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <Field label="GCash number" htmlFor="gcashNumber" hint="Shown to guests when they pay. Check it carefully."><Input id="gcashNumber" name="gcashNumber" defaultValue={s.gcashNumber} required inputMode="tel" /></Field>
            <Field label="Account name" htmlFor="gcashName"><Input id="gcashName" name="gcashName" defaultValue={s.gcashName} required /></Field>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Payment terms</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <Field label="Deposit percent" htmlFor="depositPercent" hint="Share of the price paid to reserve."><Input id="depositPercent" name="depositPercent" inputMode="numeric" defaultValue={s.depositPercent} required /></Field>
            <Field label="Full-payment days" htmlFor="fullPaymentDays" hint="A booking made within this many days of its date is paid in full."><Input id="fullPaymentDays" name="fullPaymentDays" inputMode="numeric" defaultValue={s.fullPaymentDays} required /></Field>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Spaces</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <Field label="Preparation minutes" htmlFor="prepMinutes" hint="Time kept free after every booking, for the hall and rooms it used."><Input id="prepMinutes" name="prepMinutes" inputMode="numeric" defaultValue={s.prepMinutes} required /></Field>
            <Field label="Total guest rooms" htmlFor="guestRoomsTotal" hint="Rooms are counted, not named."><Input id="guestRoomsTotal" name="guestRoomsTotal" inputMode="numeric" defaultValue={s.guestRoomsTotal} required /></Field>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Booking window</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <Field label="Days ahead guests can book" htmlFor="maxDaysAhead" hint="365 is about 12 months."><Input id="maxDaysAhead" name="maxDaysAhead" inputMode="numeric" defaultValue={s.maxDaysAhead} required /></Field>
          </CardContent>
        </Card>
        <div className="lg:col-span-2">
          <SubmitButton>Save settings</SubmitButton>
          <p className="mt-2 text-xs text-muted-foreground">Changes apply from now on. Existing bookings keep their totals and deposits. Changing the preparation time or the room total changes what is shown as available.</p>
        </div>
      </ActionForm>
    </>
  );
}
