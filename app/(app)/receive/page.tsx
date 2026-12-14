import { PageHeader } from "@/components/page-header";
import { requireSession } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { pickerItems } from "@/lib/items";
import { ReceiveForm } from "./receive-form";

export const metadata = { title: "Receive" };

export default async function ReceivePage() {
  await requireSession();
  const db = await getDb();
  const [items, suppliers] = await Promise.all([
    pickerItems(db),
    db.all<{ id: number; name: string }>("select id, name from suppliers where active order by name"),
  ]);
  return (
    <>
      <PageHeader title="Receive" description="Supplies coming in. Type the quantity and the cost on the supplier's receipt." />
      <ReceiveForm items={items} suppliers={suppliers} />
    </>
  );
}
