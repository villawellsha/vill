import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { BRAND } from "@/lib/brand";
import { getDb } from "@/lib/db";
import { activeAlarms } from "@/lib/kpi/alarms";
import { loadDataset, referenceWeek } from "@/lib/kpi/series";
import { weekOfInstant } from "@/lib/kpi/weeks";
import { launcherStaff, tilesFor, tileSummary, type Tile } from "@/lib/launcher";
import { firstParam } from "@/lib/page-data";
import { suite } from "@/lib/suite-app";
import { suiteLoginConfig } from "@/lib/suite-login";
import { asOfLabel } from "@/lib/suite/cache";
import { readSuiteSession } from "@/lib/suite/next";
import type { SuiteRole } from "@/lib/suite/session";
import { SuiteLoginForm } from "./login-form";
import { suiteLogoutAction } from "./suite-actions";

export const metadata: Metadata = { title: "Staff launcher" };
export const dynamic = "force-dynamic";

const ROLE_LABEL: Record<SuiteRole, string> = { owner: "Owner", manager: "Manager", staff: "Staff" };

const NOTICE: Record<string, string> = {
  "link-expired": "That link had expired before it was used. Tap the tile again.",
  "no-access": "Your role cannot open that app. These are the ones you can.",
};

/** The dashboard's own tile says how the latest week stands; it asks nobody. */
async function ownSummary(): Promise<string | null> {
  try {
    const ds = await loadDataset(await getDb());
    const week = referenceWeek(ds, weekOfInstant());
    if (!week) return "No weeks entered yet";
    const alarms = activeAlarms(ds, week).length;
    return alarms === 0 ? "No alarms active" : `${alarms} ${alarms === 1 ? "alarm" : "alarms"} active`;
  } catch {
    return null;
  }
}

/** One line under a tile's name. A neighbour that does not answer is said calmly, in amber, and the tile still opens. */
async function SummaryLine({ app }: { app: Tile["app"] }) {
  if (app === "kpi") {
    const line = await ownSummary();
    return line ? <p className="mt-1 text-sm text-foreground">{line}</p> : null;
  }
  const summary = await tileSummary(suite, app);
  if (summary.state === "off") return null;
  if (summary.state === "down") return <p className="mt-1 text-sm text-warn">◌ No answer just now. You can still try to open it.</p>;
  if (summary.state === "stale") {
    return (
      <p className="mt-1 text-sm text-warn">
        ◌ {summary.line ? `${summary.line} · ` : ""}as of {asOfLabel(summary.asOf)}, no answer since
      </p>
    );
  }
  return summary.line ? <p className="mt-1 text-sm text-foreground">{summary.line}</p> : <p className="mt-1 text-sm text-faint">Nothing waiting</p>;
}

function TileLink({ tile }: { tile: Tile }) {
  // A plain link, never prefetched: opening it makes a single-use token.
  return (
    <a
      href={tile.href}
      className="panel flex min-h-24 items-center gap-3 px-4 py-4 transition-colors hover:border-border-strong active:bg-secondary"
      data-tile={tile.app}
    >
      <div className="min-w-0 flex-1">
        <p className="text-lg font-semibold leading-tight">{tile.label}</p>
        <p className="text-xs text-muted-foreground">{tile.blurb}</p>
        <Suspense fallback={<p className="mt-1 text-sm text-faint">Checking…</p>}>
          <SummaryLine app={tile.app} />
        </Suspense>
      </div>
      <span aria-hidden className="shrink-0 text-xl text-muted-foreground">
        →
      </span>
    </a>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <p role="status" className="mb-4 rounded-md border border-warn/40 bg-warn-soft px-3 py-2 text-sm">
      {children}
    </p>
  );
}

export default async function LauncherPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const notice = NOTICE[firstParam((await searchParams).notice) ?? ""];
  const session = await readSuiteSession(suite);

  if (!session) {
    const config = suiteLoginConfig();
    const staff = config.ready ? await launcherStaff(suite) : { names: [], state: "off" as const, asOf: null };
    return (
      <main className="flex min-h-dvh items-start justify-center p-4 sm:items-center">
        <div className="panel w-full max-w-sm p-6">
          <p className="eyebrow">Staff sign-in</p>
          <h1 className="mt-1 text-lg font-semibold leading-snug">{BRAND.name}</h1>
          <p className="mb-5 mt-2 text-sm text-muted-foreground">One sign-in for bookings, supplies, the shop, HR and the dashboard.</p>
          {notice && <Notice>{notice}</Notice>}
          {!config.ready && (
            <p role="alert" className="mb-4 rounded-md border border-warn/40 bg-warn-soft px-3 py-2 text-sm">
              {config.reason}
            </p>
          )}
          {staff.state === "down" && <Notice>The staff list could not be loaded just now. Type your name instead.</Notice>}
          {staff.state === "stale" && <Notice>The HR system did not answer. Showing the staff list as of {asOfLabel(staff.asOf)}.</Notice>}
          <SuiteLoginForm names={staff.names} disabled={!config.ready} />
          <p className="mt-5 border-t border-border pt-4 text-xs text-muted-foreground">
            Only need the dashboard?{" "}
            <Link href="/login" className="text-primary underline underline-offset-4 hover:no-underline">
              Use its own login
            </Link>
          </p>
        </div>
      </main>
    );
  }

  const tiles = tilesFor(session.role, suite.runtime().config);
  return (
    <main className="mx-auto min-h-dvh w-full max-w-2xl px-4 py-6">
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow">{BRAND.name}</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Hello, {session.name}</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Signed in as <span className="font-medium text-foreground">{ROLE_LABEL[session.role]}</span>
          </p>
        </div>
        <form action={suiteLogoutAction}>
          <Button type="submit" variant="outline" className="h-11">
            Log out
          </Button>
        </form>
      </header>
      {notice && <Notice>{notice}</Notice>}
      {tiles.length === 0 ? (
        <p className="panel px-4 py-8 text-center text-sm text-muted-foreground">No app is linked for your role yet. Ask the owner to switch the links on.</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2" aria-label="Apps you can open">
          {tiles.map((tile) => (
            <li key={tile.app}>
              <TileLink tile={tile} />
            </li>
          ))}
        </ul>
      )}
      <p className="mt-6 text-xs text-faint">Each tile signs you in to that app for up to 12 hours. Logging out here does not sign you out of an app you have already opened: log out there too on a shared phone.</p>
    </main>
  );
}
