import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PackageForm } from "@/components/admin/package-form";
import { Notice, PageHeader, PlaceholderBadge, TextLink } from "@/components/admin/ui";
import { Button } from "@/components/ui/button";
import { countBookingsForPackage, getPackage } from "@/lib/repo/packages";
import { getSettings } from "@/lib/repo/settings";
import { deletePackageAction } from "../../actions";

export const metadata: Metadata = { title: "Edit package" };

export default async function EditPackagePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id: rawId } = await params;
  const sp = await searchParams;
  const id = Number(rawId);
  const pkg = Number.isInteger(id) ? await getPackage(id) : null;
  if (!pkg) notFound();
  const used = await countBookingsForPackage(pkg.id);
  const settings = await getSettings();
  const sampleInclusions = pkg.inclusions.filter((i) => i.startsWith("[Sample]")).length;
  const placeholderPhotos = pkg.photos.filter((src) => src.includes("-placeholder.")).length;

  return (
    <>
      <p className="mb-3 text-sm">
        <TextLink href="/admin/packages">← All packages</TextLink>
      </p>
      <PageHeader title={pkg.name} description={`/packages/${pkg.slug}`}>
        {settings.rates_are_placeholder ? <PlaceholderBadge>Placeholder rates</PlaceholderBadge> : null}
        <Button asChild variant="outline" size="sm">
          <a href={`/packages/${pkg.slug}`} target="_blank" rel="noreferrer">
            View on site ↗
          </a>
        </Button>
      </PageHeader>

      {sp.created ? <Notice tone="info" className="mb-4 max-w-3xl">Package created.</Notice> : null}
      {settings.rates_are_placeholder || sampleInclusions || placeholderPhotos ? (
        <Notice className="mb-5 max-w-3xl">
          <strong>Still has placeholder content:</strong>
          <ul className="mt-1 list-disc pl-5">
            {settings.rates_are_placeholder ? <li>Times, guest counts and rates are samples until you confirm them.</li> : null}
            {sampleInclusions ? (
              <li>
                {sampleInclusions} {sampleInclusions === 1 ? "inclusion is" : "inclusions are"} marked [Sample].
              </li>
            ) : null}
            {placeholderPhotos ? (
              <li>
                {placeholderPhotos} {placeholderPhotos === 1 ? "photo is a placeholder image" : "photos are placeholder images"}.
              </li>
            ) : null}
          </ul>
        </Notice>
      ) : null}

      <PackageForm pkg={pkg} />

      <section className="mt-10 max-w-3xl border-t pt-5">
        <h2 className="font-sans text-base font-semibold">Remove this package</h2>
        {used > 0 ? (
          <p className="mt-1 text-muted-foreground">
            {used} {used === 1 ? "booking uses" : "bookings use"} this package, so it cannot be deleted. Untick “Active” above to take it
            off the website.
          </p>
        ) : (
          <form action={deletePackageAction} className="mt-2 space-y-2">
            <input type="hidden" name="id" value={pkg.id} />
            <p className="text-muted-foreground">No booking uses this package. Deleting it cannot be undone.</p>
            <Button type="submit" variant="destructive">
              Delete package
            </Button>
          </form>
        )}
      </section>
    </>
  );
}
