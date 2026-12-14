import { Badge, type Tone } from "@/components/ui/badge";
import { STATUS_LABEL } from "@/lib/status";
import type { BookingStatus, Payment } from "@/lib/types";

const BOOKING_TONE: Record<BookingStatus, Tone> = { pending: "amber", confirmed: "green", completed: "grey", cancelled: "red" };

export function StatusBadge({ status }: { status: BookingStatus }) {
  return <Badge tone={BOOKING_TONE[status]}>{STATUS_LABEL[status]}</Badge>;
}

const PAYMENT: Record<Payment["status"], { label: string; tone: Tone }> = {
  submitted: { label: "To verify", tone: "amber" },
  verified: { label: "Verified", tone: "green" },
  rejected: { label: "Rejected", tone: "red" },
};

export function PaymentBadge({ status }: { status: Payment["status"] }) {
  return <Badge tone={PAYMENT[status].tone}>{PAYMENT[status].label}</Badge>;
}

export function OverdueBadge() {
  return <Badge tone="red">Overdue</Badge>;
}
