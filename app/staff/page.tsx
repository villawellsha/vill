import type { Metadata } from "next";
import { Suspense } from "react";
import { Facts } from "@/components/inventory/crumbs";
import { myRecord, NoRecord } from "@/components/hr/my-record";
import { Card, Loading, PageHeading } from "@/components/ui";
import { formatManilaDay } from "@/lib/dates";

export const metadata: Metadata = { title: "Staff" };

async function Overview() {
  const { record } = await myRecord();
  if (!record) return <NoRecord />;
  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <h2 className="font-medium">My record</h2>
        <Facts
          rows={[
            ["Name", record.full_name],
            ["Employee number", record.employee_no],
            ["Position", record.position],
            ["Works at", record.property ?? "No one property"],
            ["Reports to", record.supervisor ?? "Nobody"],
            ["First day", record.hired_on ? formatManilaDay(record.hired_on) : ""],
          ]}
        />
        <p className="text-sm text-muted">If something here is wrong, tell HR. Your private details and pay are kept by HR and payroll and are not shown on this site.</p>
      </Card>
    </div>
  );
}

export default function StaffPage() {
  return (
    <>
      <PageHeading title="Staff self-service" />
      <Suspense fallback={<Loading />}>
        <Overview />
      </Suspense>
    </>
  );
}
