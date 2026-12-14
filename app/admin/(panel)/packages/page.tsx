import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm, FormMessage, SelectField, SubmitButton, TextField } from "@/components/admin/form";
import { EmptyState, Notice, PageHeader, PlaceholderBadge, SOURCE_LABELS, TextLink } from "@/components/admin/ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { peso } from "@/lib/pricing";
import { listBlackouts } from "@/lib/repo/blackouts";
import { listPackages } from "@/lib/repo/packages";
import { getSettings } from "@/lib/repo/settings";
import { fmtTime, fmtWindow, isValidDate, nowManila } from "@/lib/time";
import { BLACKOUT_SOURCES, type Package } from "@/lib/types";
import { createBlackoutAction, deleteBlackoutAction } from "../actions";

export const metadata: Metadata = { title: "Packages" };

const hasPlaceholders = (p: Package) =>
  p.inclusions.some((i) => i.startsWith("[Sample]")) || p.photos.some((src) => src.includes("-placeholder."));

export default async function PackagesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const packages = await listPackages();
  const settings = await getSettings();
  const now = nowManila();
  const blackouts = await listBlackouts();
  const upcoming = blackouts.filter((k) => k.end_at >= now);
  const past = blackouts.length - upcoming.length;
  const preset = typeof sp.blackout_date === "string" && isValidDate(sp.blackout_date) ? sp.blackout_date : null;

  return (
    <>
      <PageHeader title="Packages" description="What guests can book, when, for how many, and for how much.">
        <Button asChild>
          <Link href="/admin/packages/new">New package</Link>
        </Button>
      </PageHeader>

      {settings.rates_are_placeholder ? (
        <Notice className="mb-5">
          <strong>Placeholder rates.</strong> The times, guest counts and prices below are samples, and the website labels prices as
          sample rates. Replace them with your real ones, then switch off “Rates are placeholders” in{" "}
          <TextLink href="/admin/settings">Settings</TextLink>.
        </Notice>
      ) : null}

      {packages.length === 0 ? (
        <EmptyState title="No packages yet.">
          <span>Guests cannot book until there is at least one active package.</span>
          <TextLink href="/admin/packages/new">Create the first package</TextLink>
        </EmptyState>
      ) : (
        <ul className="divide-y rounded-lg border bg-card">
          {packages.map((p) => (
            <li key={p.id}>
              <Link href={`/admin/packages/${p.id}`} className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-muted">
                <span className="min-w-0 flex-1 basis-56">
                  <span className="block font-medium">{p.name}</span>
                  <span className="block text-sm text-muted-foreground">
                    {p.kind === "stay"
                      ? `Stay · in ${fmtTime(p.start_time)}, out ${fmtTime(p.end_time)}`
                      : `Event · ${fmtTime(p.start_time)} – ${fmtTime(p.end_time)}`}{" "}
                    · {p.included_pax} guests included, max {p.max_pax}
                  </span>
                </span>
                <span className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="whitespace-nowrap">
                    {peso(p.base_rate)} weekday · {peso(p.weekend_rate)} weekend
                  </span>
                  {settings.rates_are_placeholder ? <PlaceholderBadge>Placeholder rates</PlaceholderBadge> : null}
                  {hasPlaceholders(p) ? <PlaceholderBadge>Sample details</PlaceholderBadge> : null}
                  {p.active ? <Badge variant="confirmed">Active</Badge> : <Badge variant="completed">Inactive</Badge>}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}

      <section id="blackouts" className="mt-10 scroll-mt-6 space-y-4">
        <div>
          <h2 className="font-sans text-xl font-semibold">Blackouts</h2>
          <p className="text-muted-foreground">
            Close the venue for a period: an Airbnb booking, maintenance, a family day. Guests cannot book into a blackout.
          </p>
        </div>

        {upcoming.length === 0 ? (
          <EmptyState title="No current or upcoming blackouts.">
            <span>Add one below when the venue is taken outside this system.</span>
          </EmptyState>
        ) : (
          <ul className="divide-y rounded-lg border bg-card">
            {upcoming.map((k) => (
              <li key={k.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
                <span className="min-w-0">
                  <span className="block font-medium">{k.reason || "Blocked"}</span>
                  <span className="block text-sm text-muted-foreground">
                    {fmtWindow(k.start_at, k.end_at)} · {SOURCE_LABELS[k.source] ?? k.source}
                  </span>
                </span>
                <form action={deleteBlackoutAction}>
                  <input type="hidden" name="id" value={k.id} />
                  <Button type="submit" variant="outline" size="sm" aria-label={`Remove blackout: ${k.reason}`}>
                    Remove
                  </Button>
                </form>
              </li>
            ))}
          </ul>
        )}
        {past > 0 ? <p className="text-sm text-muted-foreground">{past} past {past === 1 ? "blackout is" : "blackouts are"} hidden.</p> : null}

        <div className="rounded-lg border bg-card p-4 md:p-5">
          <h3 className="mb-3 font-sans text-base font-semibold">Add a blackout</h3>
          <ActionForm action={createBlackoutAction} className="grid max-w-3xl gap-4 sm:grid-cols-2">
            <TextField name="start_at" label="From" type="datetime-local" defaultValue={preset ? `${preset}T00:00` : undefined} />
            <TextField name="end_at" label="Until" type="datetime-local" defaultValue={preset ? `${preset}T23:59` : undefined} />
            <TextField name="reason" label="Reason" hint="e.g. Booked on Airbnb, Maintenance" />
            <SelectField
              name="source"
              label="Type"
              defaultValue="owner"
              options={BLACKOUT_SOURCES.map((s) => ({ value: s, label: SOURCE_LABELS[s] ?? s }))}
            />
            <div className="space-y-3 sm:col-span-2">
              <FormMessage />
              <SubmitButton variant="outline">Add blackout</SubmitButton>
              <p className="text-sm text-muted-foreground">A blackout cannot be saved over a confirmed booking.</p>
            </div>
          </ActionForm>
        </div>
      </section>
    </>
  );
}
