import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { buttonClass, Card, EmptyState, inputClass, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { formatManilaDay, manilaDate } from "@/lib/dates";
import { filterQuery, isReportName, readFilters, REPORTS, reportTotals, runReport, type ReportColumn, type ReportRow } from "@/lib/kpi/reports";
import { formatPesos } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Report" };

const SHOWN = 200;

function shown(column: ReportColumn, value: ReportRow[string]): string {
  if (value === null || value === undefined || value === "") return "—";
  if (column.kind === "money") return typeof value === "number" ? formatPesos(value) : "—";
  if (column.kind === "date") return formatManilaDay(String(value));
  return String(value);
}

async function Report({ params, searchParams }: Pick<PageProps<"/admin/reports/[name]">, "params" | "searchParams">) {
  const { name } = await params;
  if (!isReportName(name)) notFound();
  await requireAccess("/admin/reports");
  const definition = REPORTS[name];
  const filters = readFilters(await searchParams, manilaDate(new Date()));
  const supabase = await createClient();
  const [rows, { data: properties }] = await Promise.all([runReport(supabase, name, filters), supabase.from("properties").select("id, name").order("name")]);
  const totals = rows ? reportTotals(definition, rows) : {};
  const [first, ...rest] = definition.columns;

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-medium">{definition.title}</h2>
        <p className="text-sm text-muted">{definition.lead}</p>
      </div>
      <Card>
        <form method="get" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {definition.period ? (
            <>
              <label className="block text-sm">
                <span className="mb-1 block font-medium">From</span>
                <input type="date" name="from" defaultValue={filters.from} className={inputClass} />
              </label>
              <label className="block text-sm">
                <span className="mb-1 block font-medium">To</span>
                <input type="date" name="to" defaultValue={filters.to} className={inputClass} />
              </label>
            </>
          ) : null}
          <label className="block text-sm">
            <span className="mb-1 block font-medium">Property</span>
            <select name="property" defaultValue={filters.propertyId ?? ""} className={inputClass}>
              <option value="">All properties</option>
              {(properties ?? []).map((property) => (
                <option key={property.id} value={property.id}>
                  {property.name}
                </option>
              ))}
            </select>
          </label>
          <div className="flex items-end">
            <button type="submit" className={buttonClass("secondary")}>
              Show
            </button>
          </div>
        </form>
      </Card>

      {rows === null ? (
        <Notice tone="error">The report could not be loaded. Reload the page to try again.</Notice>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <p className="text-sm">
              {rows.length.toLocaleString("en")} {rows.length === 1 ? "row" : "rows"}
              {definition.period ? ` · ${formatManilaDay(filters.from)} to ${formatManilaDay(filters.to)}` : ` · as of ${formatManilaDay(manilaDate(new Date()))}`}
            </p>
            {/* A file download, so a plain link and not a client-side navigation. */}
            <a href={`/admin/reports/${name}/csv${filterQuery(definition, filters)}`} className={buttonClass("secondary")}>
              Download CSV
            </a>
          </div>
          {rows.length === 0 ? (
            <EmptyState title="Nothing to show">No rows match. Try another period or property.</EmptyState>
          ) : (
            <>
              <Card>
                <h3 className="mb-2 font-medium">Totals</h3>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3 lg:grid-cols-5">
                  {definition.columns
                    .filter((column) => column.total)
                    .map((column) => (
                      <div key={column.key}>
                        <dt className="text-muted">{column.label}</dt>
                        <dd className="tabular-nums">{shown(column, totals[column.key])}</dd>
                      </div>
                    ))}
                </dl>
              </Card>
              <ul className="space-y-3">
                {rows.slice(0, SHOWN).map((row, index) => (
                  <li key={index}>
                    <Card>
                      <p className="mb-2 break-words font-medium">{shown(first, row[first.key])}</p>
                      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3 lg:grid-cols-5">
                        {rest.map((column) => (
                          <div key={column.key} className="min-w-0">
                            <dt className="text-muted">{column.label}</dt>
                            <dd className={`break-words ${column.kind === "money" || column.kind === "number" ? "tabular-nums" : ""}`}>{shown(column, row[column.key])}</dd>
                          </div>
                        ))}
                      </dl>
                    </Card>
                  </li>
                ))}
              </ul>
              {rows.length > SHOWN ? <p className="text-sm text-muted">Showing the first {SHOWN} rows. The CSV file has all {rows.length.toLocaleString("en")}.</p> : null}
            </>
          )}
        </>
      )}
    </div>
  );
}

export default function ReportPage({ params, searchParams }: PageProps<"/admin/reports/[name]">) {
  return (
    <>
      <PageHeading title="Reports" />
      <p className="mb-4 text-sm">
        <Link href="/admin/reports" className="inline-flex min-h-11 items-center text-brand underline underline-offset-2">
          All reports
        </Link>
      </p>
      <Suspense fallback={<Loading label="Loading the report…" />}>
        <Report params={params} searchParams={searchParams} />
      </Suspense>
    </>
  );
}
