import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { peso } from "@/lib/pricing";
import { balanceOf, isExpiring } from "@/lib/services/bookings";
import { fmtWindow } from "@/lib/time";
import type { BookingRow } from "@/lib/types";
import { StatusBadge } from "./ui";

/** Compact, mobile-friendly list of bookings. Each row links to its detail page. */
export function BookingList({ bookings, now }: { bookings: BookingRow[]; now: string }) {
  return (
    <ul className="divide-y rounded-lg border bg-card">
      {bookings.map((b) => {
        const balance = balanceOf(b);
        return (
          <li key={b.id}>
            <Link href={`/admin/bookings/${b.id}`} className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-muted">
              <span className="min-w-0 flex-1 basis-56">
                <span className="block truncate font-medium">{b.guest_name}</span>
                <span className="block text-sm text-muted-foreground">
                  {b.package_name} · {b.pax} guests · {fmtWindow(b.start_at, b.end_at)}
                </span>
              </span>
              <span className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-mono text-xs text-muted-foreground">{b.code}</span>
                <StatusBadge status={b.status} />
                {isExpiring(b, now) ? <Badge variant="warning">Expiring</Badge> : null}
                <span className="whitespace-nowrap">
                  {peso(b.total)}
                  {b.status !== "declined" && b.status !== "cancelled" ? (
                    <span className="text-muted-foreground"> · balance {peso(balance)}</span>
                  ) : null}
                </span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
