import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate, formatDateShort, manilaToday } from "@/lib/dates";
import { dashboardData } from "@/lib/dashboard";
import { getDb } from "@/lib/db";
import { formatMins, fullName } from "@/lib/format";

export const metadata = { title: "Dashboard" };

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}

export default async function DashboardPage() {
  const today = manilaToday();
  const data = await dashboardData(await getDb(), today);
  const range = (from: string, to: string) => (from === to ? formatDateShort(from) : `${formatDateShort(from)} to ${formatDateShort(to)}`);

  if (data.headcount === 0) {
    return (
      <>
        <PageHeader title="Dashboard" description={formatDate(today)} />
        <Card>
          <div className="flex flex-col items-center gap-3 px-4 py-12 text-center">
            <p className="font-medium">No employees yet.</p>
            <p className="text-sm text-muted-foreground">Headcount, leave and lateness appear here once people are added.</p>
            <Link href="/employees/new" className={buttonVariants({ size: "sm" })}>
              Add your first employee
            </Link>
          </div>
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader title="Dashboard" description={formatDate(today)} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>Headcount</CardTitle>
            <Link href="/employees" className="text-sm text-primary underline underline-offset-4">
              All employees
            </Link>
          </CardHeader>
          <CardContent>
            <p className="tabular text-4xl font-semibold">{data.headcount}</p>
            <p className="mb-3 text-sm text-muted-foreground">current employees</p>
            <dl className="divide-y divide-border border-t border-border text-sm">
              {data.byDepartment.map((d) => (
                <div key={d.name} className="flex justify-between py-1.5">
                  <dt>{d.name}</dt>
                  <dd className="tabular font-medium">{d.n}</dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>On leave today</CardTitle>
            <span className="tabular text-sm text-muted-foreground">{data.onLeaveToday.length}</span>
          </CardHeader>
          <CardContent>
            {data.onLeaveToday.length === 0 ? (
              <Empty>No one is on approved leave today.</Empty>
            ) : (
              <ul className="space-y-2 text-sm">
                {data.onLeaveToday.map((p) => (
                  <li key={p.id}>
                    <Link href={`/employees/${p.id}?tab=leave`} className="font-medium text-primary underline underline-offset-4">
                      {fullName(p)}
                    </Link>
                    <span className="block text-muted-foreground">
                      <Badge tone="blue">{p.type_name}</Badge> {range(p.date_from, p.date_to)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Late today</CardTitle>
            <Link href="/attendance" className="text-sm text-primary underline underline-offset-4">
              Today&rsquo;s attendance
            </Link>
          </CardHeader>
          <CardContent>
            {data.lateToday.length === 0 ? (
              <Empty>No late arrivals recorded today.</Empty>
            ) : (
              <ul className="divide-y divide-border text-sm">
                {data.lateToday.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-2 py-1.5">
                    <Link href={`/employees/${p.id}?tab=attendance`} className="text-primary underline underline-offset-4">
                      {fullName(p)}
                    </Link>
                    <Badge tone="amber">
                      In {p.time_in} · {formatMins(p.late_mins)} late
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Pending leave requests</CardTitle>
            <span className="tabular text-sm text-muted-foreground">{data.pending.length}</span>
          </CardHeader>
          <CardContent>
            {data.pending.length === 0 ? (
              <Empty>Nothing is waiting for a decision.</Empty>
            ) : (
              <ul className="divide-y divide-border text-sm">
                {data.pending.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span>
                      <span className="font-medium">{fullName(r)}</span>
                      <span className="block text-muted-foreground">
                        {r.type_name} · {range(r.date_from, r.date_to)} · {r.days} day{r.days === 1 ? "" : "s"}
                      </span>
                    </span>
                    <Link href={`/leave?view=requests&status=pending#request-${r.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                      Review<span className="sr-only"> leave request from {r.first_name} {r.last_name}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Birthdays this month</CardTitle>
          </CardHeader>
          <CardContent>
            {data.birthdays.length === 0 ? (
              <Empty>No birthdays this month.</Empty>
            ) : (
              <ul className="divide-y divide-border text-sm">
                {data.birthdays.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-2 py-1.5">
                    <Link href={`/employees/${p.id}`} className="text-primary underline underline-offset-4">
                      {fullName(p)}
                    </Link>
                    <span className="tabular whitespace-nowrap text-muted-foreground">
                      {formatDateShort(`${today.slice(0, 4)}${p.birth_date.slice(4)}`).replace(/ \d{4}$/, "")}
                      {p.birth_date.slice(5) === today.slice(5) && " · today"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
