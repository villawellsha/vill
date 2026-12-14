import { Badge, type Tone } from "@/components/ui/badge";
import { STATUS_LABEL, type OrderStatus } from "@/lib/types";

const TONE: Record<OrderStatus, Tone> = { new: "amber", confirmed: "blue", shipped: "outline", delivered: "green", cancelled: "red" };

export function StatusBadge({ status }: { status: OrderStatus }) {
  return <Badge tone={TONE[status]}>{STATUS_LABEL[status]}</Badge>;
}
