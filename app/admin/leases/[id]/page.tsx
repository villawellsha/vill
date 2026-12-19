import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ChargesList, chargeLabel } from "@/components/charges-list";
import { ActionButton } from "@/components/forms/action-button";
import { FieldsForm } from "@/components/forms/fields-form";
import { Crumbs, Facts, Fold } from "@/components/inventory/crumbs";
import { Card, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { recordPaymentAction, voidChargeAction } from "@/lib/billing/actions";
import { OFFLINE_METHODS, PAYMENT_METHOD_LABELS, chargeBalance, chargesOutstanding } from "@/lib/billing/constants";
import { openChecklistAction } from "@/lib/checklists/actions";
import { INSPECTION_KIND_LABELS, INSPECTION_STATUS_LABELS, depositHeld } from "@/lib/checklists/constants";
import { formatManilaDateTime, formatManilaDay } from "@/lib/dates";
import { isUuid } from "@/lib/inventory/ids";
import {
  activateLeaseAction,
  cancelLeaseAction,
  decideLeaseRequestAction,
  endLeaseAction,
  recordNoticeAction,
  requestLeaseChangeAction,
  saveLeaseTermsAction,
  saveTenantAction,
} from "@/lib/leases/actions";
import { LEASE_REQUEST_STATUS_LABELS, LEASE_REQUEST_TYPES, LEASE_REQUEST_TYPE_LABELS, LEASE_STATUS_LABELS } from "@/lib/leases/constants";
import { listPlaces, placeLabel } from "@/lib/leads/queries";
import { centavosToInput, formatPesos } from "@/lib/money";
import { signedUrl } from "@/lib/storage";
import { createClient } from "@/lib/supabase/server";
import { ContractForm } from "./contract-form";

export const metadata: Metadata = { title: "Lease" };

const pesos = (centavos: number | null) => (centavos === null ? "Not set" : formatPesos(centavos));
const day = (date: string | null) => (date ? formatManilaDay(date) : "Not set");

async function Lease({ params }: Pick<PageProps<"/admin/leases/[id]">, "params">) {
  const { id } = await params;
  await requireAccess("/admin/leases");
  if (!isUuid(id)) notFound();
  const supabase = await createClient();
  const { data: lease } = await supabase.from("leases").select("*").eq("id", id).maybeSingle();
  if (!lease) notFound();

  const [places, { data: tenant }, { data: charges }, { data: requests }, { data: inspections }, { data: deposits }] = await Promise.all([
    listPlaces(supabase),
    lease.tenant_id ? supabase.from("tenants").select("*").eq("id", lease.tenant_id).maybeSingle() : Promise.resolve({ data: null }),
    supabase
      .from("charges")
      .select("id, type, period_start, period_end, amount_centavos, paid_centavos, due_date, status, description, void_reason")
      .eq("lease_id", id)
      .order("due_date")
      .order("created_at"),
    supabase.from("lease_requests").select("*").eq("lease_id", id).order("created_at", { ascending: false }),
    supabase.from("inspections").select("id, kind, status, tenant_acknowledged_at").eq("lease_id", id),
    supabase.from("deposit_transactions").select("type, amount_centavos").eq("lease_id", id),
  ]);
  const [contractLink, idLink] = await Promise.all([
    lease.contract_path ? signedUrl(supabase, lease.contract_path) : Promise.resolve(null),
    tenant?.id_file_path ? signedUrl(supabase, tenant.id_file_path) : Promise.resolve(null),
  ]);
  const draft = lease.status === "draft";
  const active = lease.status === "active";
  const moveIn = (inspections ?? []).find((row) => row.kind === "move_in");
  const moveOut = (inspections ?? []).find((row) => row.kind === "move_out");
  const movedOut = moveOut?.status === "completed";
  const held = depositHeld(deposits ?? []);
  const openCharges = (charges ?? []).filter((charge) => charge.status === "unpaid" || charge.status === "partial");
  const owed = chargesOutstanding(charges ?? []);
  const voidable = (charges ?? []).filter((charge) => charge.status !== "void" && charge.type !== "rent");

  return (
    <div className="space-y-6">
      <Crumbs trail={[{ href: "/admin/leases", label: "Leases" }]} />
      <PageHeading title={tenant?.legal_name || "Lease"} lead={`${LEASE_STATUS_LABELS[lease.status]} · ${placeLabel(places, lease)}`} />

      <Card className="space-y-3">
        <h2 className="text-lg font-medium">Terms</h2>
        <Facts
          rows={[
            ["Start date", day(lease.start_date)],
            ["End date", day(lease.end_date)],
            ["Monthly rent", pesos(lease.monthly_rent_centavos)],
            ["Rent due on day", lease.due_day === null ? "Not set" : String(lease.due_day)],
            ["Security deposit", pesos(lease.deposit_centavos)],
            ["Advance rent", pesos(lease.advance_centavos)],
            ...(lease.notice_date ? ([["Notice given", day(lease.notice_date)]] as [string, string][]) : []),
            ...(lease.activated_at ? ([["Activated", formatManilaDateTime(lease.activated_at)]] as [string, string][]) : []),
            ...(lease.ended_at ? ([[lease.status === "cancelled" ? "Cancelled" : "Ended", formatManilaDateTime(lease.ended_at)]] as [string, string][]) : []),
            ...(lease.end_reason !== "" ? ([["Note", lease.end_reason]] as [string, string][]) : []),
            [
              "Contract",
              lease.contract_path === null ? (
                "Not attached"
              ) : contractLink ? (
                <a href={contractLink} target="_blank" rel="noreferrer" className="text-brand underline underline-offset-2">
                  Open the contract (the link works for 10 minutes)
                </a>
              ) : (
                "Attached, but it could not be opened just now. Reload the page."
              ),
            ],
          ]}
        />
        {lease.application_id ? (
          <p className="text-sm">
            <Link href={`/admin/bookings/applications/${lease.application_id}`} className="text-brand underline underline-offset-2">
              Open the application this came from
            </Link>
          </p>
        ) : null}
        {draft ? null : <p className="text-xs text-muted">After activation the rent, dates and place do not change here. A change is a lease request below, or a new lease.</p>}
      </Card>

      {draft ? (
        <>
          <Card className="space-y-3">
            <h2 className="text-lg font-medium">Set the terms</h2>
            <p className="text-sm text-muted">Prefilled from the unit or bed and the application. Check each one before activating.</p>
            <FieldsForm
              action={saveLeaseTermsAction}
              fields={[
                { name: "start_date", label: "Start date", kind: "date" },
                { name: "end_date", label: "End date (the last day)", kind: "date" },
                { name: "rent", label: "Monthly rent (₱)", kind: "money" },
                { name: "due_day", label: "Rent due on day of the month", kind: "number", hint: "1 to 31. In a shorter month it means the last day." },
                { name: "deposit", label: "Security deposit (₱)", kind: "money", hint: "0 for none." },
                { name: "advance", label: "Advance rent (₱)", kind: "money", hint: "0 for none." },
              ]}
              values={{
                start_date: lease.start_date ?? "",
                end_date: lease.end_date ?? "",
                rent: lease.monthly_rent_centavos === null ? "" : centavosToInput(lease.monthly_rent_centavos),
                due_day: lease.due_day === null ? "" : String(lease.due_day),
                deposit: lease.deposit_centavos === null ? "" : centavosToInput(lease.deposit_centavos),
                advance: lease.advance_centavos === null ? "" : centavosToInput(lease.advance_centavos),
              }}
              hidden={{ id: lease.id }}
              submitLabel="Save terms"
              idPrefix="terms"
              kind="secondary"
            />
          </Card>
          <Card className="space-y-3">
            <h2 className="text-lg font-medium">Activate</h2>
            <p className="text-sm">
              Activating sets the place to Occupied, turns the tenant&apos;s hold into this lease, and creates the deposit, advance and rent charges. It is refused
              while another lease is active on the place or it is held for someone else.
            </p>
            <ActionButton action={activateLeaseAction} hidden={{ id: lease.id }} kind="primary" confirm="Activate this lease? Its rent and dates cannot be edited afterwards." pendingLabel="Activating…">
              Activate lease
            </ActionButton>
            <Fold title="Cancel this draft instead">
              <FieldsForm
                action={cancelLeaseAction}
                fields={[{ name: "reason", label: "Reason", kind: "text", maxLength: 1000 }]}
                hidden={{ id: lease.id }}
                submitLabel="Cancel draft lease"
                idPrefix="cancel"
                kind="secondary"
              />
            </Fold>
          </Card>
        </>
      ) : null}

      {tenant ? (
        <Card className="space-y-3">
          <h2 className="text-lg font-medium">Tenant</h2>
          <p className="text-sm">
            ID:{" "}
            {tenant.id_file_path === null ? (
              "not on file"
            ) : idLink ? (
              <a href={idLink} target="_blank" rel="noreferrer" className="text-brand underline underline-offset-2">
                open (the link works for 10 minutes)
              </a>
            ) : (
              "on file, but it could not be opened just now"
            )}
          </p>
          <FieldsForm
            action={saveTenantAction}
            fields={[
              { name: "legal_name", label: "Legal name", kind: "text", maxLength: 200 },
              { name: "mobile", label: "Mobile number", kind: "tel", maxLength: 40, optional: true },
              { name: "emergency_contact", label: "Emergency contact", kind: "text", maxLength: 300, wide: true, optional: true, hint: "A name and a number." },
              { name: "notes", label: "Notes for staff", kind: "textarea", maxLength: 2000, wide: true, optional: true },
            ]}
            values={{ legal_name: tenant.legal_name, mobile: tenant.mobile, emergency_contact: tenant.emergency_contact, notes: tenant.notes }}
            hidden={{ id: tenant.id }}
            submitLabel="Save tenant record"
            idPrefix="tenant"
            kind="secondary"
          />
          {draft || active ? <ContractForm leaseId={lease.id} tenantProfileId={tenant.profile_id} hasContract={lease.contract_path !== null} /> : null}
        </Card>
      ) : (
        <Notice tone="error">This lease has no tenant on record, so it cannot be activated.</Notice>
      )}

      <section className="space-y-3">
        <h2 className="text-lg font-medium">Charge schedule</h2>
        <ChargesList charges={charges ?? []} />
        <p className="text-sm">
          <Link href="/admin/finance/payments" className="text-brand underline underline-offset-2">
            See payments and receipts
          </Link>
        </p>
      </section>

      {(active || lease.status === "ended") && owed > 0 ? (
        <Card className="space-y-3">
          <h2 className="text-lg font-medium">Record a payment</h2>
          <p className="text-sm">
            For money received in cash, by bank transfer or by e-wallet. {formatPesos(owed)} is still to pay on this lease. The payment is applied to the oldest
            charge first, a receipt is issued and the tenant is told.
          </p>
          <FieldsForm
            action={recordPaymentAction}
            fields={[
              { name: "amount", label: "Amount received (₱)", kind: "money" },
              { name: "method", label: "How it was paid", kind: "select", options: OFFLINE_METHODS.map((method) => ({ value: method, label: PAYMENT_METHOD_LABELS[method] })) },
              { name: "paid_on", label: "Date received", kind: "date", optional: true, hint: "Today when left empty." },
              { name: "reference", label: "Reference number", kind: "text", maxLength: 100, optional: true },
              {
                name: "charge_id",
                label: "Apply first to",
                kind: "select",
                wide: true,
                emptyLabel: "The oldest charge first",
                options: openCharges.map((charge) => ({ value: charge.id, label: `${chargeLabel(charge)} · ${formatPesos(chargeBalance(charge))} left` })),
              },
              { name: "note", label: "Note", kind: "text", maxLength: 500, wide: true, optional: true },
            ]}
            values={{ method: "cash" }}
            hidden={{ lease_id: lease.id }}
            submitLabel="Record payment"
            pendingLabel="Recording…"
            idPrefix="pay"
          />
        </Card>
      ) : null}

      {voidable.length > 0 ? (
        <Fold title="Void a charge">
          <p className="mb-3 text-sm">
            For a charge made by mistake, or a fee you waive. A charge with a payment on it can be voided only by an admin; its money then shows as not yet applied.
            Rent is not voided here: it follows the lease dates.
          </p>
          <FieldsForm
            action={voidChargeAction}
            fields={[
              { name: "charge_id", label: "Charge", kind: "select", wide: true, options: voidable.map((charge) => ({ value: charge.id, label: `${chargeLabel(charge)} · ${formatPesos(charge.amount_centavos)}` })) },
              { name: "reason", label: "Reason", kind: "text", maxLength: 300, wide: true },
            ]}
            values={{ charge_id: voidable[0].id }}
            submitLabel="Void charge"
            idPrefix="void"
            kind="secondary"
          />
        </Fold>
      ) : null}

      {draft || lease.status === "cancelled" ? null : (
        <Card className="space-y-3">
          <h2 className="text-lg font-medium">Checklists and deposit</h2>
          <ul className="space-y-1 text-sm">
            {[moveIn, moveOut].map((row) =>
              row ? (
                <li key={row.id}>
                  <Link href={`/admin/checklists/${row.id}`} className="inline-flex min-h-11 items-center text-brand underline underline-offset-2">
                    {INSPECTION_KIND_LABELS[row.kind]}
                  </Link>{" "}
                  · {INSPECTION_STATUS_LABELS[row.status]}
                  {row.status === "completed" ? (row.tenant_acknowledged_at ? " · acknowledged by the tenant" : " · not yet acknowledged by the tenant") : ""}
                </li>
              ) : null,
            )}
          </ul>
          {moveIn ? null : (
            <ActionButton action={openChecklistAction} hidden={{ lease_id: lease.id, kind: "move_in" }}>
              Open the move-in checklist
            </ActionButton>
          )}
          {active && !moveOut ? (
            <>
              <p className="text-sm">When the tenant is leaving, start the move-out checklist. It begins as a copy of the move-in checklist.</p>
              <ActionButton action={openChecklistAction} hidden={{ lease_id: lease.id, kind: "move_out" }}>
                Start the move-out checklist
              </ActionButton>
            </>
          ) : null}
          <p className="text-sm">
            Deposit held: <span className="font-medium">{formatPesos(Math.max(0, held))}</span>
            {movedOut && held > 0 ? " · to be returned to the tenant. " : ". "}
            <Link href="/admin/finance/deposits" className="text-brand underline underline-offset-2">
              Open Deposits
            </Link>
          </p>
        </Card>
      )}

      {active ? (
        <>
          <Card className="space-y-3">
            <h2 className="text-lg font-medium">Notice to vacate</h2>
            <p className="text-sm">
              Sets the tenant&apos;s last day, shows the place as On notice with the day it becomes free, and voids rent after the last day. The last month is charged by the day.
            </p>
            <FieldsForm
              action={recordNoticeAction}
              fields={[
                { name: "notice_date", label: "Date notice was given", kind: "date", optional: true, hint: "Today when left empty." },
                { name: "end_date", label: "Last day", kind: "date", hint: `On or before ${day(lease.end_date)}.` },
              ]}
              values={{ notice_date: lease.notice_date ?? "", end_date: lease.notice_date ? (lease.end_date ?? "") : "" }}
              hidden={{ id: lease.id }}
              submitLabel={lease.notice_date ? "Change notice" : "Record notice"}
              idPrefix="notice"
              kind="secondary"
            />
          </Card>
          <Card className="space-y-3">
            <h2 className="text-lg font-medium">End the lease</h2>
            {movedOut ? (
              <>
                <p className="text-sm">The move-out checklist is completed and the deposit is settled. Ending voids unpaid charges for anything after today and sets the place to Available, or to Maintenance when a blocking ticket is open.</p>
                <FieldsForm
                  action={endLeaseAction}
                  fields={[{ name: "reason", label: "Note", kind: "text", maxLength: 1000, optional: true }]}
                  hidden={{ id: lease.id }}
                  submitLabel="End lease"
                  idPrefix="end"
                  kind="secondary"
                />
              </>
            ) : (
              <p className="text-sm">A lease is ended after its move-out checklist is completed. {moveOut ? "Finish the checklist above first." : "Start the move-out checklist above first."} Every key handed to the tenant must be back, or marked lost.</p>
            )}
          </Card>
        </>
      ) : null}

      <section className="space-y-3">
        <h2 className="text-lg font-medium">Requests</h2>
        {(requests ?? []).length === 0 ? <p className="text-sm text-muted">The tenant has made no request on this lease.</p> : null}
        {(requests ?? []).map((request) => (
          <Card key={request.id} className="space-y-3">
            <p className="font-medium">
              {LEASE_REQUEST_TYPE_LABELS[request.type]}: last day {formatManilaDay(request.requested_date)}
            </p>
            <p className="text-sm text-muted">
              {LEASE_REQUEST_STATUS_LABELS[request.status]} · asked {formatManilaDateTime(request.created_at)}
              {request.fee_centavos > 0 ? ` · fee charged ${formatPesos(request.fee_centavos)}` : ""}
            </p>
            {request.reason !== "" ? <p className="whitespace-pre-line text-sm">{request.reason}</p> : null}
            {request.decision_note !== "" ? <p className="text-sm">Answer: {request.decision_note}</p> : null}
            {request.status === "pending" ? (
              <FieldsForm
                action={decideLeaseRequestAction}
                fields={[
                  { name: "decision", label: "Decision", kind: "select", options: [{ value: "approve", label: "Approve" }, { value: "decline", label: "Decline" }] },
                  { name: "note", label: "Note for the tenant (a reason is needed to decline)", kind: "textarea", maxLength: 1000, wide: true, optional: true },
                ]}
                values={{ decision: "approve" }}
                hidden={{ id: request.id, lease_id: lease.id }}
                submitLabel="Decide"
                idPrefix={`decide-${request.id}`}
                kind="secondary"
              />
            ) : null}
          </Card>
        ))}
        {active ? (
          <Fold title="Enter a request the tenant made in person">
            <FieldsForm
              action={requestLeaseChangeAction}
              fields={[
                { name: "type", label: "Request", kind: "select", options: LEASE_REQUEST_TYPES.map((type) => ({ value: type, label: LEASE_REQUEST_TYPE_LABELS[type] })) },
                { name: "date", label: "Last day asked for", kind: "date" },
                { name: "reason", label: "Reason", kind: "textarea", maxLength: 1000, wide: true, optional: true },
              ]}
              values={{ type: "extension" }}
              hidden={{ lease_id: lease.id }}
              submitLabel="Add request"
              idPrefix="request"
              kind="secondary"
            />
            <p className="mt-2 text-xs text-muted">Fees for an extension or an early move-out come from Settings and are charged when the request is approved.</p>
          </Fold>
        ) : null}
      </section>
    </div>
  );
}

export default function LeasePage({ params }: PageProps<"/admin/leases/[id]">) {
  return (
    <Suspense fallback={<Loading label="Loading the lease…" />}>
      <Lease params={params} />
    </Suspense>
  );
}
