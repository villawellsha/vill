import { requireAccess } from "@/lib/auth";
import Link from "next/link";
import { PageTitle } from "@/components/admin-ui";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, Table, Td, Th } from "@/components/ui/table";
import { listHalls, listPackages, spacesLabel } from "@/lib/catalog";
import { formatSlotTimes } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { guestsLabel, peso } from "@/lib/format";
import { priceLabel } from "@/lib/pricing";
import { PackageForm } from "./package-form";

export const metadata = { title: "Packages" };

export default async function PackagesAdminPage() {
  await requireAccess("owner");
  const db = await getDb();
  const packages = await listPackages(db);
  const halls = await listHalls(db);
  return (
    <>
      <PageTitle title="Packages" />
      <Card>
        {packages.length === 0 ? (
          <EmptyState title="No packages yet">
            <p>Run <code className="rounded bg-muted px-1.5 py-0.5">npm run seed</code> on the server to load the villa&apos;s six packages and two halls, or add a package with the form below.</p>
          </EmptyState>
        ) : (
          <Table>
            <thead><tr><Th sticky>Package</Th><Th>Group</Th><Th>Guests</Th><Th>Price</Th><Th>Damage deposit</Th><Th>Spaces</Th><Th>Time slots</Th><Th>Status</Th></tr></thead>
            <tbody>
              {packages.map((p) => (
                <tr key={p.id} className="hover:bg-muted/50">
                  <Td sticky><Link href={`/admin/packages/${p.id}`} className="whitespace-nowrap font-semibold text-primary underline underline-offset-4">{p.name}</Link></Td>
                  <Td className="capitalize">{p.group_name}</Td>
                  <Td className="tabular whitespace-nowrap">{guestsLabel(p.min_guests, p.max_guests)}</Td>
                  <Td className="tabular whitespace-nowrap">{priceLabel(p)}</Td>
                  <Td className="tabular">{peso(p.damage_deposit)}</Td>
                  <Td className="min-w-44">{spacesLabel(p)}</Td>
                  <Td className="tabular whitespace-nowrap text-xs">
                    {p.slots.length === 0 ? <span className="font-semibold text-bad">None: cannot be booked</span> : p.slots.map((s) => (
                      <span key={s.id} className={`block ${s.active ? "" : "text-muted-foreground line-through"}`}>{s.label}, {formatSlotTimes(s.start_time, s.end_time, s.ends_next_day)}</span>
                    ))}
                  </Td>
                  <Td>{p.active ? <Badge tone="green">Active</Badge> : <Badge tone="grey">Off</Badge>}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Card className="mt-6">
        <CardHeader><CardTitle>Add a package</CardTitle></CardHeader>
        <CardContent><PackageForm pkg={null} halls={halls} /></CardContent>
      </Card>
    </>
  );
}
