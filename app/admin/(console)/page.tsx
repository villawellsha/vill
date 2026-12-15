import { requireAccess } from "@/lib/auth";
import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { BookingLine, PageTitle, primaryLink } from "@/components/admin-ui";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/table";
import { getDashboard } from "@/lib/admin";
import { formatDate, formatMonth, formatSpan, formatStamp, manilaToday, addDays } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { peso } from "@/lib/format";
import { KIND_LABEL } from "@/lib/payments";
import { rejectPaymentAction, verifyPaymentAction } from "./actions";

export const metadata = { title: "Dashboard" };

export default async function DashboardPage() {
  await requireAccess("manage");
  const db = await getDb();
  const d = await getDashboard(db);
  const today = manilaToday();

  return (
    <>
      <PageTitle title="Dashboard">
        <Link href="/admin/bookings/new" className={primaryLink}>New booking</Link>
      </PageTitle>

      {d.counts.packages === 0 && (
        <Card className="mb-5 border-dashed">
          <EmptyState title="The database is empty">
            <p>There are no packages yet, so guests cannot book. Run <code className="rounded bg-muted px-1.5 py-0.5">npm run seed</code> on the server to load the villa&apos;s six packages, or add them yourself.</p>
            <Link href="/admin/packages" className={`${primaryLink} mt-4`}>Go to packages</Link>
          </EmptyState>
        </Card>
      )}

      <div className="grid gap-5 lg:grid-cols-3 [&>*]:min-w-0">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Payments waiting to be verified ({d.waiting.length})</CardTitle></CardHeader>
          {d.waiting.length === 0 ? (
            <EmptyState title="Nothing to verify">When a guest submits a GCash reference, it appears here.</EmptyState>
          ) : (
            <ul className="divide-y divide-border">
              {d.waiting.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
                  <div className="min-w-0">
                    <p>
                      <span className="tabular text-base font-semibold">{peso(p.amount)}</span> · {KIND_LABEL[p.kind]} ·{" "}
                      <Link href={`/admin/bookings/${p.booking_id}`} className="font-semibold text-primary underline underline-offset-4">{p.code}</Link>
                    </p>
                    <p className="text-xs text-muted-foreground">GCash ref. <span className="tabular font-semibold text-foreground">{p.reference}</span> · {p.customer_name} · {p.package_snapshot}, {formatSpan(p.start_at, p.start_at).split(",").slice(0, 2).join(",")}</p>
                    <p className="text-xs text-muted-foreground">Submitted {formatStamp(p.created_at)}</p>
                  </div>
                  <div className="flex gap-2">
                    <ActionForm action={verifyPaymentAction} messageClassName="max-w-56">
                      <input type="hidden" name="paymentId" value={p.id} />
                      <SubmitButton size="sm" pendingText="…">Verify</SubmitButton>
                    </ActionForm>
                    <ActionForm action={rejectPaymentAction} confirm={`Reject this ${peso(p.amount)} payment? If it is the booking's first payment, the booking is cancelled and the date is freed.`} messageClassName="max-w-56">
                      <input type="hidden" name="paymentId" value={p.id} />
                      <SubmitButton size="sm" variant="outline" pendingText="…">Reject</SubmitButton>
                    </ActionForm>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader><CardTitle>Money verified in {formatMonth(today.slice(0, 7))}</CardTitle></CardHeader>
          <CardContent>
            <p className="tabular text-3xl font-semibold">{peso(d.verifiedThisMonth)}</p>
            <p className="mt-1 text-xs text-muted-foreground">Deposits, balances and full payments verified this month, less refunds. Damage deposits are not included.</p>
            <p className="mt-4 text-sm">Damage deposits held now: <span className="tabular font-semibold">{peso(d.damageHeld)}</span></p>
          </CardContent>
        </Card>

        {([["Today", today, d.today], ["Tomorrow", addDays(today, 1), d.tomorrow]] as const).map(([label, date, list]) => (
          <Card key={label}>
            <CardHeader>
              <CardTitle>{label} · {formatDate(date)}</CardTitle>
              <Link href={`/admin/calendar?day=${date}`} className="text-sm text-primary underline underline-offset-4">Day view</Link>
            </CardHeader>
            {list.length === 0 ? (
              <EmptyState title="No bookings">
                <Link href={`/admin/bookings/new?date=${date}`} className="text-primary underline underline-offset-4">Add a staff booking</Link>
              </EmptyState>
            ) : (
              <ul className="divide-y divide-border">{list.map((b) => (<BookingLine key={b.id} booking={b} />))}</ul>
            )}
          </Card>
        ))}

        <Card>
          <CardHeader><CardTitle>Overdue balance or damage deposit ({d.overdue.length})</CardTitle></CardHeader>
          {d.overdue.length === 0 ? (
            <EmptyState title="Nothing overdue">Bookings appear here when the balance or the damage deposit is unpaid less than 24 hours before the start.</EmptyState>
          ) : (
            <ul className="divide-y divide-border">
              {d.overdue.map((b) => (
                <li key={b.id} className="px-4 py-2.5">
                  <Link href={`/admin/bookings/${b.id}`} className="font-semibold text-primary underline underline-offset-4">{b.code}</Link> {b.customer_name}
                  <span className="block text-xs text-muted-foreground">{formatSpan(b.start_at, b.end_at)}</span>
                  <span className="tabular block text-xs">
                    {b.money.balance > 0 && <>Balance {peso(b.money.balance)}</>}
                    {b.money.balance > 0 && b.money.damageDue > 0 && " · "}
                    {b.money.damageDue > 0 && <>Damage deposit {peso(b.money.damageDue)}</>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
