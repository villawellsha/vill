import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Card, Loading, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { REPORT_NAMES, REPORTS } from "@/lib/kpi/reports";

export const metadata: Metadata = { title: "Reports" };

async function ReportList() {
  await requireAccess("/admin/reports");
  return (
    <ul className="grid gap-4 sm:grid-cols-2">
      {REPORT_NAMES.map((name) => (
        <li key={name}>
          <Card className="h-full space-y-2">
            <h2 className="font-medium">{REPORTS[name].title}</h2>
            <p className="text-sm text-muted">{REPORTS[name].lead}</p>
            <Link href={`/admin/reports/${name}`} className="inline-flex min-h-11 items-center text-sm text-brand underline underline-offset-2">
              Open {REPORTS[name].title.toLowerCase()}
            </Link>
          </Card>
        </li>
      ))}
    </ul>
  );
}

export default function ReportsPage() {
  return (
    <>
      <PageHeading title="Reports" lead="Each report can be read here and downloaded as a CSV file for a spreadsheet." />
      <Suspense fallback={<Loading />}>
        <ReportList />
      </Suspense>
    </>
  );
}
