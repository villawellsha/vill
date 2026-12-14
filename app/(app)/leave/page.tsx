import Link from "next/link";
import { LeaveRequestsTable } from "@/components/leave-requests";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, Table, Td, Th } from "@/components/ui/table";
import { statusGrid } from "@/lib/attendance";
import { addMonths, dayOfWeek, eachDate, formatMonth, isMonth, manilaToday, monthRange, weekdayShort } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { listEmployees } from "@/lib/employees";
import { fullName } from "@/lib/format";
import { balancesForAll, listLeaveTypes, listRequests, type LeaveStatus } from "@/lib/leave";
import { cn } from "@/lib/utils";
import { FileLeaveForm } from "./file-form";

export const metadata = { title: "Leave" };

const VIEWS = [
  { key: "requests", label: "Requests" },
  { key: "balances", label: "Balances" },
  { key: "calendar", label: "Calendar" },
] as const;
const STATUSES: LeaveStatus[] = ["pending", "approved", "denied", "cancelled"];

export default async function LeavePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const view = VIEWS.some((v) => v.key === sp.view) ? sp.view! : "requests";
  const today = manilaToday();

  return (
    <>
      <PageHeader title="Leave" />
      <nav aria-label="Leave views" className="mb-4 overflow-x-auto border-b border-border">
        <ul className="flex gap-1">
          {VIEWS.map((v) => (
            <li key={v.key}>
              <Link
                href={`/leave?view=${v.key}`}
                aria-current={view === v.key ? "page" : undefined}
                className={cn(
                  "flex h-10 items-center whitespace-nowrap border-b-2 px-3 text-sm font-medium",
                  view === v.key ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {v.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {view === "requests" && <RequestsView status={STATUSES.find((s) => s === sp.status)} today={today} />}
      {view === "balances" && <BalancesView year={Number(sp.year) || Number(today.slice(0, 4))} />}
      {view === "calendar" && <CalendarView month={sp.month && isMonth(sp.month) ? sp.month : today.slice(0, 7)} today={today} />}
    </>
  );
}

async function RequestsView({ status, today }: { status?: LeaveStatus; today: string }) {
  const db = await getDb();
  const requests = await listRequests(db, { status });
  const employees = (await listEmployees(db)).map((e) => ({ id: e.id, label: `${fullName(e)} (${e.employee_no})` }));
  const types = (await listLeaveTypes(db, true)).map((t) => ({ id: t.id, label: `${t.name}${t.paid ? "" : " (unpaid)"}` }));
  const canFile = employees.length > 0 && types.length > 0;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>File a request</CardTitle>
        </CardHeader>
        {canFile ? (
          <CardContent>
            <FileLeaveForm employees={employees} types={types} today={today} />
          </CardContent>
        ) : (
          <EmptyState title={employees.length === 0 ? "No employees to file leave for yet." : "No active leave types."}>
            <Link href={employees.length === 0 ? "/employees/new" : "/settings#leave-types"} className={buttonVariants({ size: "sm" })}>
              {employees.length === 0 ? "Add an employee" : "Add a leave type in settings"}
            </Link>
          </EmptyState>
        )}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Requests</CardTitle>
          <ul className="flex flex-wrap gap-1" aria-label="Filter by status">
            {[undefined, ...STATUSES].map((s) => (
              <li key={s ?? "all"}>
                <Link
                  href={`/leave?view=requests${s ? `&status=${s}` : ""}`}
                  aria-current={status === s ? "true" : undefined}
                  className={cn(buttonVariants({ variant: status === s ? "default" : "outline", size: "sm" }), "capitalize")}
                >
                  {s ?? "All"}
                </Link>
              </li>
            ))}
          </ul>
        </CardHeader>
        {requests.length === 0 ? (
          <EmptyState title={status ? `No ${status} requests.` : "No leave requests yet."}>
            {status ? (
              <Link href="/leave?view=requests" className="text-primary underline underline-offset-4">
                Show all requests
              </Link>
            ) : (
              "File the first one with the form above."
            )}
          </EmptyState>
        ) : (
          <LeaveRequestsTable requests={requests} />
        )}
      </Card>
    </div>
  );
}

async function BalancesView({ year }: { year: number }) {
  const db = await getDb();
  const types = (await listLeaveTypes(db)).filter((t) => t.active);
  const employees = await listEmployees(db);
  const allBalances = await balancesForAll(db, year, types);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Balances for {year}</CardTitle>
        <div className="flex gap-2">
          <Link href={`/leave?view=balances&year=${year - 1}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
            ← {year - 1}
          </Link>
          <Link href={`/leave?view=balances&year=${year + 1}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
            {year + 1} →
          </Link>
        </div>
      </CardHeader>
      {employees.length === 0 || types.length === 0 ? (
        <EmptyState title={employees.length === 0 ? "No employees yet." : "No active leave types."}>
          <Link href={employees.length === 0 ? "/employees/new" : "/settings#leave-types"} className={buttonVariants({ size: "sm" })}>
            {employees.length === 0 ? "Add your first employee" : "Add a leave type in settings"}
          </Link>
        </EmptyState>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th sticky rowSpan={2} className="align-bottom">
                Employee
              </Th>
              {types.map((t) => (
                <Th key={t.id} colSpan={3} scope="colgroup" className="border-l border-border text-center">
                  {t.name}
                </Th>
              ))}
            </tr>
            <tr>
              {types.map((t) => (
                <FragmentCols key={t.id} />
              ))}
            </tr>
          </thead>
          <tbody>
            {employees.map((e) => {
              const balances = allBalances.get(e.id) ?? [];
              return (
                <tr key={e.id}>
                  <Td sticky>
                    <Link href={`/employees/${e.id}?tab=leave&year=${year}`} className="text-primary underline underline-offset-4">
                      {fullName(e)}
                    </Link>
                  </Td>
                  {balances.map((b) => (
                    <BalanceCells key={b.type.id} credits={b.credits} used={b.used} remaining={b.remaining} overridden={b.overridden} />
                  ))}
                </tr>
              );
            })}
          </tbody>
        </Table>
      )}
      <p className="border-t border-border px-4 py-3 text-sm text-muted-foreground">
        Used counts approved requests only. An asterisk marks credits edited by hand; edit them on the employee&rsquo;s Leave tab.
      </p>
    </Card>
  );
}

function FragmentCols() {
  return (
    <>
      <Th className="border-l border-border text-right">Credits</Th>
      <Th className="text-right">Used</Th>
      <Th className="text-right">Remaining</Th>
    </>
  );
}

function BalanceCells({ credits, used, remaining, overridden }: { credits: number | null; used: number; remaining: number | null; overridden: boolean }) {
  return (
    <>
      <Td className="tabular border-l border-border text-right">
        {credits === null ? "No limit" : credits}
        {overridden && <span title="Edited by hand">*</span>}
      </Td>
      <Td className="tabular text-right">{used}</Td>
      <Td className={cn("tabular text-right font-semibold", remaining !== null && remaining <= 0 && "text-red-800")}>{remaining === null ? "—" : remaining}</Td>
    </>
  );
}

async function CalendarView({ month, today }: { month: string; today: string }) {
  const db = await getDb();
  const { from, to } = monthRange(month);
  const employees = await listEmployees(db, { status: "all" });
  const grid = await statusGrid(db, { from, to, today });
  const dates = eachDate(from, to);
  const byDate = new Map(
    dates.map((date) => {
      const out: { id: number; name: string; approved: boolean; type: string | null }[] = [];
      for (const e of employees) {
        const day = grid.get(e.id)?.get(date);
        if (!day) continue;
        const name = `${e.first_name.split(" ")[0]} ${e.last_name}`;
        if (day.status === "on_leave") out.push({ id: e.id, name, approved: true, type: day.leaveType });
        else if (day.pendingLeave && day.workDay && day.status !== "present") out.push({ id: e.id, name, approved: false, type: null });
      }
      return [date, out] as const;
    }),
  );
  const anyone = [...byDate.values()].some((list) => list.length > 0);
  const lead = dayOfWeek(from);

  const Person = ({ p }: { p: { id: number; name: string; approved: boolean; type: string | null } }) => (
    <Link
      href={`/employees/${p.id}?tab=leave`}
      className={cn(
        "block truncate rounded px-1.5 py-0.5 text-xs font-medium",
        p.approved ? "bg-blue-700 text-white" : "border border-dashed border-blue-700 text-blue-900",
      )}
    >
      {p.name}
      <span className="sr-only">{p.approved ? `, approved ${p.type ?? "leave"}` : ", pending approval"}</span>
    </Link>
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle>{formatMonth(month)}</CardTitle>
        <div className="flex gap-2">
          <Link href={`/leave?view=calendar&month=${addMonths(month, -1)}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
            ← Previous month
          </Link>
          <Link href={`/leave?view=calendar&month=${addMonths(month, 1)}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
            Next month →
          </Link>
        </div>
      </CardHeader>
      <p className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-2 text-xs">
        <span className="rounded bg-blue-700 px-1.5 py-0.5 font-medium text-white">Approved</span>
        <span className="rounded border border-dashed border-blue-700 px-1.5 py-0.5 font-medium text-blue-900">Pending</span>
        <span className="text-muted-foreground">Only scheduled work days that are not holidays are shown.</span>
      </p>

      {!anyone && <EmptyState title="No one is on leave this month.">Approved and pending requests appear here.</EmptyState>}

      {/* Phones: a list of the days that have someone out. */}
      {anyone && (
        <ul className="divide-y divide-border md:hidden">
          {dates
            .filter((d) => byDate.get(d)!.length > 0)
            .map((d) => (
              <li key={d} className="grid grid-cols-[4.5rem_1fr] gap-2 px-4 py-2">
                <span className={cn("tabular text-sm", d === today && "font-bold")}>
                  {weekdayShort(dayOfWeek(d))} {Number(d.slice(8))}
                </span>
                <span className="flex flex-wrap gap-1">
                  {byDate.get(d)!.map((p) => (
                    <Person key={p.id} p={p} />
                  ))}
                </span>
              </li>
            ))}
        </ul>
      )}

      {/* Larger screens: a month grid. */}
      {anyone && (
        <div className="hidden md:block">
          <div className="grid grid-cols-7 border-b border-border bg-muted text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {[0, 1, 2, 3, 4, 5, 6].map((n) => (
              <div key={n} className="px-2 py-1.5">
                {weekdayShort(n)}
              </div>
            ))}
          </div>
          <ol className="grid grid-cols-7">
            {Array.from({ length: lead }, (_, i) => (
              <li key={`lead-${i}`} aria-hidden="true" className="min-h-24 border-b border-r border-border bg-muted/40" />
            ))}
            {dates.map((d) => (
              <li key={d} className={cn("min-h-24 min-w-0 space-y-1 border-b border-r border-border p-1.5", d === today && "bg-accent")}>
                <span className={cn("tabular block text-xs text-muted-foreground", d === today && "font-bold text-foreground")}>
                  {Number(d.slice(8))}
                  {d === today && " · today"}
                </span>
                {byDate.get(d)!.map((p) => (
                  <Person key={p.id} p={p} />
                ))}
              </li>
            ))}
          </ol>
        </div>
      )}
    </Card>
  );
}
