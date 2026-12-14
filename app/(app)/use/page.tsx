import { PageHeader } from "@/components/page-header";
import { requireSession } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { pickerItems } from "@/lib/items";
import { UseForm } from "./use-form";

export const metadata = { title: "Use" };

export default async function UsePage() {
  await requireSession();
  const items = await pickerItems(await getDb(), "consumable");
  return (
    <>
      <PageHeader title="Use" description="Supplies going out. Reusable items are never used: count them, or the owner adjusts them." />
      <UseForm items={items} />
    </>
  );
}
