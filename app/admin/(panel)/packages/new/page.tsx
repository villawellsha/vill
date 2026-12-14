import type { Metadata } from "next";
import { PackageForm } from "@/components/admin/package-form";
import { PageHeader, TextLink } from "@/components/admin/ui";

export const metadata: Metadata = { title: "New package" };

export default function NewPackagePage() {
  return (
    <>
      <p className="mb-3 text-sm">
        <TextLink href="/admin/packages">← All packages</TextLink>
      </p>
      <PageHeader title="New package" />
      <PackageForm />
    </>
  );
}
