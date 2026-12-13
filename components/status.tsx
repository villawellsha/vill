import { Badge, type Tone } from "@/components/ui/badge";

const EMPLOYMENT: Record<string, { label: string; tone: Tone }> = {
  regular: { label: "Regular", tone: "green" },
  probationary: { label: "Probationary", tone: "amber" },
  resigned: { label: "Resigned", tone: "grey" },
};

export function EmploymentBadge({ status }: { status: string }) {
  const s = EMPLOYMENT[status] ?? { label: status, tone: "grey" as Tone };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}
