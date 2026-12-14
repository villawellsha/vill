import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/table";
import { requireOwnerPage } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { listCategories, listUnits } from "@/lib/settings";
import { createItemAction } from "../actions";
import { ItemForm } from "../item-form";

export const metadata = { title: "Add item" };

export default async function NewItemPage() {
  await requireOwnerPage();
  const db = await getDb();
  const [categories, units] = await Promise.all([listCategories(db), listUnits(db)]);
  return (
    <>
      <PageHeader title="Add item" description="Quantity and average cost come from the ledger, never from this form." />
      <Card>
        {categories.length === 0 || units.length === 0 ? (
          <EmptyState title="Add a category and a unit first">
            An item needs both. Add them in <Link href="/settings" className="text-primary underline underline-offset-4">Settings</Link>, then come back.
          </EmptyState>
        ) : (
          <CardContent>
            <ItemForm
              action={createItemAction}
              categories={categories}
              units={units}
              cancelHref="/items"
              values={{ sku: "", name: "", categoryId: "", unitId: "", kind: "consumable", minOnHand: "0", storageNote: "", active: true }}
            />
          </CardContent>
        )}
      </Card>
    </>
  );
}
