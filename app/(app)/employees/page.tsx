import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { EmploymentBadge } from "@/components/status";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label, Select } from "@/components/ui/input";
import { EmptyState, Table, Td, Th } from "@/components/ui/table";
import { formatDateShort } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { get } from "@/lib/db-core";
import { listEmployees, referenceLists, SORTS, type EmployeeFilter, type SortKey } from "@/lib/employees";
import { fullName } from "@/lib/format";

export const metadata = { title: "Employees" };

const COLUMNS: { key: SortKey; label: string }[] = [
  { key: "employee_no", label: "No." },
  { key: "name", label: "Name" },
  { key: "position", label: "Position" },
  { key: "department", label: "Department" },
  { key: "status", label: "Status" },
  { key: "date_hired", label: "Date hired" },
];
const STATUSES = ["active", "all", "probationary", "regular", "resigned"] as const;

export default async function EmployeesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const db = await getDb();
  const filter: EmployeeFilter = {
    q: sp.q ?? "",
    departmentId: Number(sp.department) || undefined,
    status: STATUSES.includes(sp.status as (typeof STATUSES)[number]) ? (sp.status as EmployeeFilter["status"]) : "active",
    sort: sp.sort && sp.sort in SORTS ? (sp.sort as SortKey) : "name",
    dir: sp.dir === "desc" ? "desc" : "asc",
  };
  const employees = await listEmployees(db, filter);
  const { departments } = await referenceLists(db);
  const total = (await get<{ n: number }>(db, "SELECT COUNT(*)::int AS n FROM employees"))?.n ?? 0;

  const sortHref = (key: SortKey) => {
    const params = new URLSearchParams();
    if (filter.q) params.set("q", filter.q);
    if (filter.departmentId) params.set("department", String(filter.departmentId));
    if (filter.status !== "active") params.set("status", filter.status!);
    params.set("sort", key);
    params.set("dir", filter.sort === key && filter.dir === "asc" ? "desc" : "asc");
    return `/employees?${params}`;
  };

  return (
    <>
      <PageHeader title="Employees" description={`${employees.length} shown`}>
        <Link href="/employees/new" className={buttonVariants()}>
          Add employee
        </Link>
      </PageHeader>

      <Card>
        <form method="get" className="grid gap-3 border-b border-border p-4 sm:grid-cols-[1fr_12rem_12rem_auto] sm:items-end">
          <div>
            <Label htmlFor="q">Search by name or number</Label>
            <Input id="q" name="q" type="search" defaultValue={filter.q} />
          </div>
          <div>
            <Label htmlFor="department">Department</Label>
            <Select id="department" name="department" defaultValue={filter.departmentId ?? ""}>
              <option value="">All departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="status">Status</Label>
            <Select id="status" name="status" defaultValue={filter.status}>
              <option value="active">Current employees</option>
              <option value="probationary">Probationary</option>
              <option value="regular">Regular</option>
              <option value="resigned">Resigned</option>
              <option value="all">Everyone</option>
            </Select>
          </div>
          <Button type="submit" variant="outline">
            Apply
          </Button>
        </form>

        {employees.length === 0 ? (
          total === 0 ? (
            <EmptyState title="No employees yet.">
              <Link href="/employees/new" className={buttonVariants({ size: "sm" })}>
                Add your first employee
              </Link>
            </EmptyState>
          ) : (
            <EmptyState title="No employees match these filters.">
              <Link href="/employees" className="text-primary underline underline-offset-4">
                Clear the filters
              </Link>
            </EmptyState>
          )
        ) : (
          <Table>
            <thead>
              <tr>
                {COLUMNS.map((column) => {
                  const active = filter.sort === column.key;
                  return (
                    <Th key={column.key} sticky={column.key === "name"} aria-sort={active ? (filter.dir === "asc" ? "ascending" : "descending") : undefined}>
                      <Link href={sortHref(column.key)} className="inline-flex items-center gap-1 hover:text-foreground">
                        {column.label}
                        <span aria-hidden="true">{active ? (filter.dir === "asc" ? "▲" : "▼") : "↕"}</span>
                      </Link>
                    </Th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {employees.map((e) => (
                <tr key={e.id} className="hover:bg-muted/50">
                  <Td className="tabular whitespace-nowrap">{e.employee_no}</Td>
                  <Td sticky>
                    <Link href={`/employees/${e.id}`} className="text-primary underline underline-offset-4">
                      {fullName(e)}
                    </Link>
                  </Td>
                  <Td>{e.position_title}</Td>
                  <Td>{e.department_name}</Td>
                  <Td>
                    <EmploymentBadge status={e.employment_status} />
                  </Td>
                  <Td className="tabular whitespace-nowrap">{formatDateShort(e.date_hired)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
