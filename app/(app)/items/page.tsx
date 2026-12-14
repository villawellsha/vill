import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { KindBadge, SampleDataNote, StatusBadge } from "@/components/status";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { EmptyState, Table, Td, Th } from "@/components/ui/table";
import { requireSession } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { getMeta } from "@/lib/db-core";
import { listItems } from "@/lib/items";
import { formatCentavos, formatPeso, withUnit } from "@/lib/qty";
import { listCategories } from "@/lib/settings";
import { cn } from "@/lib/utils";

export const metadata = { title: "Items" };

type Search = { q?: string; category?: string; kind?: string; status?: string; sort?: string; dir?: string };

export default async function ItemsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const actor = await requireSession();
  const owner = actor.role === "owner";
  const sp = await searchParams;
  const db = await getDb();
  const [items, categories, total, seeded] = await Promise.all([
    listItems(db, actor.role, { q: sp.q, categoryId: Number(sp.category) || undefined, kind: sp.kind, status: sp.status, sort: sp.sort, dir: sp.dir }),
    listCategories(db),
    db.get<{ n: number }>("select count(*)::int as n from items"),
    getMeta(db, "seeded"),
  ]);
  const filtered = Boolean(sp.q || sp.category || sp.kind || (sp.status && sp.status !== "all"));

  const sortLink = (key: string, label: string, numeric = false) => {
    const active = (sp.sort ?? "sku") === key;
    const dir = active && sp.dir !== "desc" ? "desc" : "asc";
    const params = new URLSearchParams({ ...(sp.q ? { q: sp.q } : {}), ...(sp.category ? { category: sp.category } : {}), ...(sp.kind ? { kind: sp.kind } : {}), ...(sp.status ? { status: sp.status } : {}), sort: key, dir });
    return (
      <Th className={numeric ? "text-right" : undefined} aria-sort={active ? (sp.dir === "desc" ? "descending" : "ascending") : undefined}>
        <Link href={`/items?${params}`} className="inline-flex items-center gap-1 hover:text-foreground">
          {label}
          <span aria-hidden="true">{active ? (sp.dir === "desc" ? "▼" : "▲") : ""}</span>
        </Link>
      </Th>
    );
  };

  return (
    <>
      <PageHeader title="Items" description={`${items.length} of ${total?.n ?? 0} items shown`}>
        {owner && (
          <Link href="/items/new" className={buttonVariants()}>
            Add item
          </Link>
        )}
      </PageHeader>
      {seeded && <SampleDataNote />}
      <form method="get" className="mb-4 grid grid-cols-2 gap-2 md:flex md:flex-wrap md:items-end">
        <div className="col-span-2 md:w-64">
          <label htmlFor="q" className="sr-only">Search by SKU or name</label>
          <Input id="q" name="q" type="search" defaultValue={sp.q ?? ""} placeholder="Search SKU or name" />
        </div>
        <div>
          <label htmlFor="category" className="sr-only">Category</label>
          <Select id="category" name="category" defaultValue={sp.category ?? ""}>
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </Select>
        </div>
        <div>
          <label htmlFor="kind" className="sr-only">Kind</label>
          <Select id="kind" name="kind" defaultValue={sp.kind ?? ""}>
            <option value="">All kinds</option>
            <option value="consumable">Consumable</option>
            <option value="reusable">Reusable</option>
          </Select>
        </div>
        <div>
          <label htmlFor="status" className="sr-only">Status</label>
          <Select id="status" name="status" defaultValue={sp.status ?? "all"}>
            <option value="all">All statuses</option>
            <option value="low">Low (at or below minimum)</option>
            <option value="out">Out of stock</option>
            <option value="inactive">Inactive</option>
          </Select>
        </div>
        <div className="flex gap-2">
          <button type="submit" className={buttonVariants({ variant: "secondary" })}>Filter</button>
          {filtered && (
            <Link href="/items" className={buttonVariants({ variant: "ghost" })}>Clear</Link>
          )}
        </div>
      </form>
      <Card>
        {items.length === 0 ? (
          filtered ? (
            <EmptyState title="No items match these filters">
              <Link href="/items" className="text-primary underline underline-offset-4">Clear the filters</Link>
            </EmptyState>
          ) : (
            <EmptyState title="No items yet">
              {owner ? (
                <>
                  Set up categories and units in <Link href="/settings" className="text-primary underline underline-offset-4">Settings</Link>, then{" "}
                  <Link href="/items/new" className="text-primary underline underline-offset-4">add the first item</Link>.
                </>
              ) : (
                "Ask the owner to add the items the villa keeps in stock."
              )}
            </EmptyState>
          )
        ) : (
          <Table>
            <thead>
              <tr>
                {sortLink("sku", "SKU")}
                {sortLink("name", "Name")}
                {sortLink("category", "Category")}
                {sortLink("kind", "Kind")}
                <Th>Unit</Th>
                {sortLink("qty", "On hand", true)}
                {sortLink("min", "Minimum", true)}
                {owner && sortLink("cost", "Avg cost", true)}
                {owner && sortLink("value", "Stock value", true)}
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className={cn("hover:bg-muted/50", !item.active && "text-muted-foreground")}>
                  <Td className="whitespace-nowrap tabular">{item.sku}</Td>
                  <Td className="min-w-40">
                    <Link href={`/items/${item.id}`} className="font-medium text-primary underline underline-offset-2">{item.name}</Link>
                  </Td>
                  <Td className="whitespace-nowrap">{item.category}</Td>
                  <Td><KindBadge kind={item.kind} /></Td>
                  <Td>{item.unit}</Td>
                  <Td className="whitespace-nowrap text-right tabular font-medium">{withUnit(item.qty, item.unit)}</Td>
                  <Td className="whitespace-nowrap text-right tabular">{withUnit(item.minOnHand, item.unit)}</Td>
                  {owner && <Td className="text-right tabular">{formatPeso(item.avgCost ?? 0)}</Td>}
                  {owner && <Td className="text-right tabular">{formatCentavos(item.valueCentavos ?? 0)}</Td>}
                  <Td><StatusBadge status={item.status} /></Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
