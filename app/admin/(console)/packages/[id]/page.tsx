import { requireAccess } from "@/lib/auth";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageTitle } from "@/components/admin-ui";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { listHalls, listPackages } from "@/lib/catalog";
import { getDb } from "@/lib/db";
import type { Slot } from "@/lib/types";
import { removePackageAction, removeSlotAction, saveSlotAction } from "../actions";
import { PackageForm } from "../package-form";

export const metadata = { title: "Edit package" };

export default async function EditPackagePage({ params }: { params: Promise<{ id: string }> }) {
  await requireAccess("owner");
  const id = Number((await params).id);
  const db = await getDb();
  const pkg = (await listPackages(db)).find((p) => p.id === id);
  if (!pkg) notFound();
  const halls = await listHalls(db);

  return (
    <>
      <p className="mb-2 text-sm"><Link href="/admin/packages" className="text-primary underline underline-offset-4">← All packages</Link></p>
      <PageTitle title={pkg.name}>
        {pkg.active ? <Badge tone="green">Active</Badge> : <Badge tone="grey">Off</Badge>}
        <Link href={`/packages/${pkg.code}`} className="text-sm text-primary underline underline-offset-4">View on the site</Link>
      </PageTitle>

      <Card>
        <CardHeader><CardTitle>Details and price</CardTitle></CardHeader>
        <CardContent><PackageForm pkg={pkg} halls={halls} /></CardContent>
      </Card>

      <Card className="mt-6">
        <CardHeader><CardTitle>Time slots</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          {pkg.slots.length === 0 && <p className="rounded-md border border-dashed border-input px-3 py-3 text-muted-foreground">No time slots yet. Guests cannot book this package until it has one: add it below.</p>}
          {pkg.slots.map((slot) => (<SlotRow key={slot.id} packageId={pkg.id} slot={slot} />))}
          <div className="border-t border-border pt-4">
            <h3 className="mb-2 font-semibold">Add a time slot</h3>
            <SlotRow packageId={pkg.id} slot={null} />
          </div>
        </CardContent>
      </Card>

      <Card className="mt-6">
        <CardHeader><CardTitle>Remove this package</CardTitle></CardHeader>
        <CardContent>
          <ActionForm action={removePackageAction} confirm={`Remove ${pkg.name}? If it has bookings it is switched off instead of deleted.`}>
            <input type="hidden" name="id" value={pkg.id} />
            <SubmitButton variant="destructive" size="sm">Delete package</SubmitButton>
            <p className="mt-2 text-xs text-muted-foreground">A package that a booking uses is never deleted: it is switched off, and its bookings stay as they are.</p>
          </ActionForm>
        </CardContent>
      </Card>
    </>
  );
}

function SlotRow({ packageId, slot }: { packageId: number; slot: Slot | null }) {
  const key = slot ? slot.id : "new";
  return (
    <div className="flex flex-wrap items-start gap-3">
      <ActionForm action={saveSlotAction} resetOnSuccess={!slot} className="grid flex-1 basis-80 grid-cols-2 gap-3 sm:grid-cols-[1.2fr_1fr_1fr_auto]" messageClassName="col-span-full">
        <input type="hidden" name="packageId" value={packageId} />
        {slot && <input type="hidden" name="slotId" value={slot.id} />}
        <Field label="Label" htmlFor={`label-${key}`} className="col-span-2 sm:col-span-1"><Input id={`label-${key}`} name="label" defaultValue={slot?.label} required maxLength={40} placeholder="Day" /></Field>
        <Field label="Starts" htmlFor={`start-${key}`}><Input id={`start-${key}`} name="start" type="time" defaultValue={slot?.start_time} required /></Field>
        <Field label="Ends" htmlFor={`end-${key}`}><Input id={`end-${key}`} name="end" type="time" defaultValue={slot?.end_time} required /></Field>
        <div className="col-span-2 flex items-end pb-0.5 sm:col-span-1"><SubmitButton variant={slot ? "outline" : "default"} className="h-10">{slot ? "Save" : "Add slot"}</SubmitButton></div>
        <div className="col-span-full flex flex-wrap gap-x-5 gap-y-1">
          <label className="flex items-center gap-2"><input type="checkbox" name="endsNextDay" defaultChecked={slot?.ends_next_day === 1} className="h-4 w-4 accent-[var(--primary)]" /> Ends next day</label>
          <label className="flex items-center gap-2"><input type="checkbox" name="active" defaultChecked={slot ? slot.active === 1 : true} className="h-4 w-4 accent-[var(--primary)]" /> Active</label>
        </div>
      </ActionForm>
      {slot && (
        <ActionForm action={removeSlotAction} confirm={`Delete the ${slot.label} slot? If it has bookings it is switched off instead.`} className="pt-[1.7rem]" messageClassName="max-w-48">
          <input type="hidden" name="slotId" value={slot.id} />
          <SubmitButton variant="ghost" className="h-10 text-bad">Delete</SubmitButton>
        </ActionForm>
      )}
    </div>
  );
}
