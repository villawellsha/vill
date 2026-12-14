"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { submitBooking, type BookingState } from "@/app/actions/booking";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { fieldErrors, guestDetailsSchema } from "@/lib/validation";
import { OCCASIONS, occasionLabel } from "@/lib/types";

type Details = { guest_name: string; mobile: string; email: string; occasion: string; requests: string };
const EMPTY: Details = { guest_name: "", mobile: "", email: "", occasion: "", requests: "" };
const STORAGE_KEY = "vw-booking-details";

export interface Summary {
  packageName: string;
  when: string;
  guests: string;
  lines: { label: string; amount: string }[];
  total: string;
  deposit: string;
  depositPercent: number;
}

/**
 * Steps ④ (your details) and ⑤ (review). The date, guests and package live in
 * the URL; personal details are kept out of it and held in this tab only.
 */
export function BookingFinish({
  step,
  selection,
  summary,
  defaultOccasion,
  detailsHref,
  reviewHref,
  packageHref,
}: {
  step: "details" | "review";
  selection: Record<string, string | number>;
  summary: Summary;
  defaultOccasion: string;
  detailsHref: string;
  reviewHref: string;
  packageHref: string;
}) {
  const router = useRouter();
  const [details, setDetails] = useState<Details>({ ...EMPTY, occasion: defaultOccasion });
  const [loaded, setLoaded] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [result, setResult] = useState<BookingState>({});
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(STORAGE_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (saved) setDetails((d) => ({ ...d, ...JSON.parse(saved) }));
    } catch {
      /* private mode: carry on without saved details */
    }
    setLoaded(true);
  }, []);

  const parsed = guestDetailsSchema.safeParse(details);

  // Review needs valid details; if someone lands here without them, go back a step.
  useEffect(() => {
    if (loaded && step === "review" && !parsed.success) router.replace(detailsHref);
  }, [loaded, step, parsed.success, router, detailsHref]);

  function set<K extends keyof Details>(key: K, value: string) {
    setDetails((d) => ({ ...d, [key]: value }));
  }
  function validateField(key: keyof Details) {
    const res = guestDetailsSchema.safeParse(details);
    const all = res.success ? {} : fieldErrors(res.error);
    setErrors((e) => ({ ...e, [key]: all[key] ?? "" }));
  }

  if (step === "details") {
    return (
      <form
        noValidate
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          const res = guestDetailsSchema.safeParse(details);
          if (!res.success) {
            setErrors(fieldErrors(res.error));
            const form = e.currentTarget;
            requestAnimationFrame(() => form.querySelector<HTMLElement>("[aria-invalid=true]")?.focus());
            return;
          }
          try {
            sessionStorage.setItem(STORAGE_KEY, JSON.stringify(details));
          } catch {
            /* ignore */
          }
          router.push(reviewHref);
        }}
      >
        <Field id="guest_name" label="Your name" error={errors.guest_name}>
          {(p) => <Input {...p} name="guest_name" autoComplete="name" value={details.guest_name} onChange={(e) => set("guest_name", e.target.value)} onBlur={() => validateField("guest_name")} required />}
        </Field>
        <Field id="mobile" label="Mobile number" hint="Format: 09XXXXXXXXX or +639XXXXXXXXX. We confirm by text or call." error={errors.mobile}>
          {(p) => <Input {...p} name="mobile" type="tel" inputMode="tel" autoComplete="tel" value={details.mobile} onChange={(e) => set("mobile", e.target.value)} onBlur={() => validateField("mobile")} required />}
        </Field>
        <Field id="email" label="Email" optional error={errors.email}>
          {(p) => <Input {...p} name="email" type="email" autoComplete="email" value={details.email} onChange={(e) => set("email", e.target.value)} onBlur={() => validateField("email")} />}
        </Field>
        <Field id="occasion" label="Occasion" error={errors.occasion}>
          {(p) => (
            <Select {...p} name="occasion" value={details.occasion} onChange={(e) => set("occasion", e.target.value)} onBlur={() => validateField("occasion")} required>
              <option value="">Choose one</option>
              {OCCASIONS.map((o) => (
                <option key={o.slug} value={o.slug}>
                  {o.singular}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field id="requests" label="Special requests" optional hint="Caterer, set-up time, anything we should prepare for." error={errors.requests}>
          {(p) => <Textarea {...p} name="requests" maxLength={1000} value={details.requests} onChange={(e) => set("requests", e.target.value)} />}
        </Field>
        <Button type="submit" variant="accent" size="lg" className="w-full">
          Review my booking
        </Button>
      </form>
    );
  }

  if (!loaded || !parsed.success) {
    return <p className="py-10 text-center text-muted-foreground">Loading your details…</p>;
  }

  const row = "flex items-baseline justify-between gap-4 py-3";
  return (
    <div>
      <dl className="divide-y rounded-lg border bg-card px-5">
        <div className={row}>
          <dt className="text-muted-foreground">Package</dt>
          <dd className="text-right font-medium">{summary.packageName}</dd>
        </div>
        <div className={row}>
          <dt className="text-muted-foreground">When</dt>
          <dd className="text-right font-medium">{summary.when}</dd>
        </div>
        <div className={row}>
          <dt className="text-muted-foreground">Guests</dt>
          <dd className="text-right font-medium">{summary.guests}</dd>
        </div>
        <div className={row}>
          <dt className="text-muted-foreground">Name</dt>
          <dd className="text-right font-medium">{details.guest_name}</dd>
        </div>
        <div className={row}>
          <dt className="text-muted-foreground">Mobile</dt>
          <dd className="text-right font-medium">{parsed.data.mobile}</dd>
        </div>
        {details.email ? (
          <div className={row}>
            <dt className="text-muted-foreground">Email</dt>
            <dd className="break-all text-right font-medium">{details.email}</dd>
          </div>
        ) : null}
        <div className={row}>
          <dt className="text-muted-foreground">Occasion</dt>
          <dd className="text-right font-medium">{occasionLabel(details.occasion)}</dd>
        </div>
        {details.requests ? (
          <div className="py-3">
            <dt className="text-muted-foreground">Special requests</dt>
            <dd className="mt-1 whitespace-pre-wrap">{details.requests}</dd>
          </div>
        ) : null}
      </dl>
      <p className="mt-2 text-right">
        <Link href={detailsHref} className="inline-flex min-h-11 items-center text-accent underline underline-offset-4">
          Edit my details
        </Link>
      </p>

      <dl className="mt-4 rounded-lg border bg-card px-5">
        {summary.lines.map((l) => (
          <div key={l.label} className={row}>
            <dt className="text-muted-foreground">{l.label}</dt>
            <dd className="font-medium">{l.amount}</dd>
          </div>
        ))}
        <div className={`${row} border-t`}>
          <dt className="text-lg font-semibold">Total</dt>
          <dd className="text-2xl font-semibold">{summary.total}</dd>
        </div>
        <div className={`${row} border-t`}>
          <dt>Deposit to secure your date ({summary.depositPercent}%)</dt>
          <dd className="font-semibold">{summary.deposit}</dd>
        </div>
      </dl>

      {result.message ? (
        <div role="alert" className="mt-4 rounded-md bg-[var(--status-off-bg)] p-4 text-[var(--status-off)]">
          <p>{result.message}</p>
          {result.unavailable ? (
            <p className="mt-2">
              <Link href={packageHref} className="font-semibold underline underline-offset-4">
                See what is available
              </Link>
            </p>
          ) : null}
        </div>
      ) : null}

      <Button
        type="button"
        variant="accent"
        size="lg"
        className="mt-6 w-full"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const res = await submitBooking({ selection, details });
            if (res) {
              setResult(res);
              if (res.errors && Object.values(res.errors).some(Boolean)) router.push(detailsHref);
            } else {
              try {
                sessionStorage.removeItem(STORAGE_KEY);
              } catch {
                /* ignore */
              }
            }
          })
        }
      >
        {pending ? "Sending your request…" : "Send booking request"}
      </Button>
      <p className="mt-3 text-center text-sm text-muted-foreground">No payment now. We confirm within 24 hours, then you pay the deposit.</p>
    </div>
  );
}
