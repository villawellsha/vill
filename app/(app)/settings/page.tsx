import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/table";
import { requireOwnerPage } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { listItems } from "@/lib/items";
import { qtyPlain, withUnit } from "@/lib/qty";
import { listCategories, listSuppliers, listUnits } from "@/lib/settings";
import { MinimumsForm } from "./minimums-form";
import { NamedList } from "./named-list";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  await requireOwnerPage();
  const db = await getDb();
  const [categories, units, suppliers, items] = await Promise.all([listCategories(db), listUnits(db), listSuppliers(db), listItems(db, "owner", { sort: "category" })]);
  return (
    <>
      <PageHeader title="Settings" description="Categories, units, suppliers and minimums. Anything in use can be renamed but not deleted." />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Categories</CardTitle></CardHeader>
          <NamedList kind="category" noun="category" rows={categories} emptyHint="Add one below, for example Guest Amenities or Linens." />
        </Card>
        <Card>
          <CardHeader><CardTitle>Units</CardTitle></CardHeader>
          <NamedList kind="unit" noun="unit" rows={units} emptyHint="Add one below, for example pc, pack, kg or L." />
        </Card>
      </div>
      <Card className="mt-4">
        <CardHeader><CardTitle>Suppliers</CardTitle></CardHeader>
        <NamedList kind="supplier" noun="supplier" rows={suppliers} emptyHint="Add the shops and distributors the villa buys from. They appear on the receive page." />
      </Card>
      <Card className="mt-4 scroll-mt-4" id="minimums">
        <CardHeader>
          <CardTitle>Minimum on hand</CardTitle>
          <span className="text-sm text-muted-foreground">The alarm level: an item at or below it shows as Low.</span>
        </CardHeader>
        {items.length === 0 ? (
          <EmptyState title="No items yet">
            <Link href="/items/new" className="text-primary underline underline-offset-4">Add the first item</Link>, then set its minimum here.
          </EmptyState>
        ) : (
          <MinimumsForm
            rows={items.map((i) => ({ id: i.id, sku: i.sku, name: i.name, category: i.category, unit: i.unit, onHand: withUnit(i.qty, i.unit), min: qtyPlain(i.minOnHand), active: i.active }))}
          />
        )}
      </Card>
    </>
  );
}
