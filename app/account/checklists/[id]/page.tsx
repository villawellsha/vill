import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ChecklistLines, DepositSummaryCard, photoLinks } from "@/components/checklists/checklist-parts";
import { ActionButton } from "@/components/forms/action-button";
import { Crumbs } from "@/components/inventory/crumbs";
import { Card, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { acknowledgeChecklistAction } from "@/lib/checklists/actions";
import { INSPECTION_KIND_LABELS } from "@/lib/checklists/constants";
import { formatManilaDateTime } from "@/lib/dates";
import { isUuid } from "@/lib/inventory/ids";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Checklist" };

async function MyChecklist({ params }: Pick<PageProps<"/account/checklists/[id]">, "params">) {
  const { id } = await params;
  await requireAccess("/account/checklists");
  if (!isUuid(id)) notFound();
  const supabase = await createClient();
  const { data: tenantId } = await supabase.rpc("my_tenant_id");
  if (!tenantId) notFound();
  const { data: inspection } = await supabase.from("inspections").select("*").eq("id", id).eq("status", "completed").maybeSingle();
  if (!inspection) notFound();
  // Only the tenant of the lease, also for someone whose role could read everyone's.
  const { data: lease } = await supabase.from("leases").select("id").eq("id", inspection.lease_id).eq("tenant_id", tenantId).maybeSingle();
  if (!lease) notFound();
  const { data: rows } = await supabase.from("inspection_items").select("*").eq("inspection_id", id).order("sort_order").order("created_at");
  const items = rows ?? [];
  const links = await photoLinks(supabase, items);

  return (
    <div className="space-y-6">
      <Crumbs trail={[{ href: "/account/checklists", label: "My checklists" }]} />
      <PageHeading title={INSPECTION_KIND_LABELS[inspection.kind]} lead={inspection.completed_at ? `Completed ${formatManilaDateTime(inspection.completed_at)}` : undefined} />
      <ChecklistLines items={items} links={links} moveOut={inspection.kind === "move_out"} />
      {inspection.kind === "move_out" && inspection.summary ? <DepositSummaryCard summary={inspection.summary} /> : null}
      <Card className="space-y-3">
        <h2 className="text-lg font-medium">Acknowledge</h2>
        {inspection.tenant_acknowledged_at ? (
          <Notice tone="ok">You acknowledged this checklist {formatManilaDateTime(inspection.tenant_acknowledged_at)}.</Notice>
        ) : (
          <>
            <p className="text-sm">Acknowledging says you have read this checklist. If something on it is wrong, tell our staff before you acknowledge it.</p>
            <ActionButton action={acknowledgeChecklistAction} hidden={{ inspection_id: inspection.id }} kind="primary">
              I have read this checklist
            </ActionButton>
          </>
        )}
      </Card>
    </div>
  );
}

export default function MyChecklistPage({ params }: PageProps<"/account/checklists/[id]">) {
  return (
    <Suspense fallback={<Loading label="Loading the checklist…" />}>
      <MyChecklist params={params} />
    </Suspense>
  );
}
