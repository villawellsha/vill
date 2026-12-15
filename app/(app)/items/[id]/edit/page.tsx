import { notFound } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { requireOwnerPage } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { getItem, hasUseMovement } from "@/lib/items";
import { qtyPlain } from "@/lib/qty";
import { listCategories, listUnits } from "@/lib/settings";
import { updateItemAction } from "../../actions";
import { ItemForm } from "../../item-form";

export const metadata = { title: "Edit item" };

export default async function EditItemPage({ params }: { params: Promise<{ id: string }> }) {
  await requireOwnerPage();
  const id = Number((await params).id);
  const db = await getDb();
  const item = Number.isInteger(id) ? await getItem(db, "owner", id) : null;
  if (!item) notFound();
  const [categories, units, used] = await Promise.all([listCategories(db), listUnits(db), hasUseMovement(db, id)]);
  return (
    <>
      <PageHeader title={`Edit ${item.name}`} description="Quantity and average cost are not editable. Use Adjust quantity or Correct cost on the item card." />
      <Card>
        <CardContent>
          <ItemForm
            action={updateItemAction}
            categories={categories}
            units={units}
            kindLocked={used}
            cancelHref={`/items/${item.id}`}
            values={{
              id: item.id, sku: item.sku, name: item.name, categoryId: item.categoryId, unitId: item.unitId, kind: item.kind,
              minOnHand: qtyPlain(item.minOnHand), storageNote: item.storageNote ?? "", active: item.active, soldInShop: item.soldInShop,
            }}
          />
        </CardContent>
      </Card>
    </>
  );
}
