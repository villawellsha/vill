import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Card, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { hrLinks, hrPowers } from "@/lib/hr/access";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "HR" };

async function Overview() {
  const viewer = await requireAccess("/admin/hr");
  const powers = hrPowers(viewer);
  const supabase = await createClient();
  // Row Level Security decides which records are counted: all of them for HR and payroll, a supervisor's own team otherwise.
  const { count, error } = await supabase.from("employees").select("id", { count: "exact", head: true }).eq("status", "active");
  const links = hrLinks(viewer).filter((link) => link.href !== "/admin/hr");
  return (
    <div className="space-y-4">
      {error ? <Notice tone="error">The employee records could not be loaded. Reload the page to try again.</Notice> : null}
      <Card className="space-y-2">
        <h2 className="font-medium">{powers.hr || powers.payroll ? "Active employees" : "People who report to you (and you)"}</h2>
        <p className="text-2xl font-semibold tabular-nums">{count ?? 0}</p>
        <p className="text-sm text-muted">
          {powers.hr
            ? "You keep employee records, private details and documents."
            : powers.payroll
              ? "You enter pay and read private details. Employee records are kept by HR."
              : "You see the people who report to you. Private details and pay are not shown to supervisors."}
        </p>
      </Card>
      <ul className="grid gap-3 sm:grid-cols-2">
        {links.map((link) => (
          <li key={link.href}>
            <Link href={link.href} className="flex min-h-11 items-center rounded-lg border border-line bg-paper px-4 font-medium text-brand hover:bg-wash">
              {link.label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function HrPage() {
  return (
    <>
      <PageHeading title="HR" lead="Employee records, schedules, attendance, leave and pay periods. This system prepares payroll; it does not compute pay." />
      <Suspense fallback={<Loading />}>
        <Overview />
      </Suspense>
    </>
  );
}
