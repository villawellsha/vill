import { Button } from "@/components/ui/button";

/** Date + package, leading to /availability. A plain GET form: no script needed. */
export function QuickCheck({ packages, minDate, maxDate }: { packages: { code: string; name: string }[]; minDate: string; maxDate: string }) {
  const control = "h-12 w-full rounded-lg border border-input bg-card px-3 text-base text-foreground";
  return (
    <form action="/availability" method="get" className="grid gap-3 rounded-2xl bg-card/95 p-4 text-foreground shadow-2xl sm:grid-cols-[1fr_1.3fr_auto] sm:items-end sm:p-5">
      <div>
        <label htmlFor="qc-date" className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-muted-foreground">Date</label>
        <input id="qc-date" name="date" type="date" min={minDate} max={maxDate} defaultValue={minDate} className={control} />
      </div>
      <div>
        <label htmlFor="qc-package" className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-muted-foreground">Package</label>
        <select id="qc-package" name="package" className={control} defaultValue="">
          <option value="">Any package</option>
          {packages.map((p) => (<option key={p.code} value={p.code}>{p.name}</option>))}
        </select>
      </div>
      <Button type="submit" size="lg" className="h-12 w-full sm:w-auto">Check availability</Button>
    </form>
  );
}
