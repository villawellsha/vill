import type { Metadata } from "next";
import { Suspense } from "react";
import { HrNav } from "@/components/hr/hr-nav";

/** HR pages hold personal data: never indexed. next.config.ts also sends `Cache-Control: no-store` for them. */
export const metadata: Metadata = { title: "HR", robots: { index: false, follow: false } };

export default function HrLayout({ children }: LayoutProps<"/admin/hr">) {
  return (
    <>
      <Suspense fallback={<div className="mb-4 min-h-11" />}>
        <HrNav />
      </Suspense>
      {children}
    </>
  );
}
