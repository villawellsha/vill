import * as React from "react";
import Link from "next/link";
import type { BookingWithMoney } from "@/lib/admin";
import { formatSpan } from "@/lib/dates";
import { peso } from "@/lib/format";
import { OverdueBadge, StatusBadge } from "./status";

export function PageTitle({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-semibold">{title}</h1>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

export const linkButton = "inline-flex h-9 items-center justify-center rounded-md border border-input bg-card px-3 text-sm font-medium hover:bg-muted";
export const primaryLink = "inline-flex h-9 items-center justify-center rounded-md bg-primary px-3 text-sm font-semibold text-primary-foreground hover:bg-primary/90";

/** A compact booking line for the dashboard and the day view. */
export function BookingLine({ booking }: { booking: BookingWithMoney }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2.5">
      <span className="min-w-0">
        <Link href={`/admin/bookings/${booking.id}`} className="font-semibold text-primary underline underline-offset-4">{booking.code}</Link>{" "}
        <span className="font-medium">{booking.package_snapshot}</span>
        <span className="block text-xs text-muted-foreground">{formatSpan(booking.start_at, booking.end_at)} · {booking.customer_name} · {booking.guests} guests</span>
      </span>
      <span className="flex items-center gap-2 text-xs">
        {booking.money.balance > 0 && <span className="tabular">Balance {peso(booking.money.balance)}</span>}
        {booking.overdue && <OverdueBadge />}
        <StatusBadge status={booking.status} />
      </span>
    </li>
  );
}
