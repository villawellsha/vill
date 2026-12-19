import { addLateFees, sendPaymentReminders } from "@/lib/billing/jobs";
import { expireHolds } from "@/lib/bookings/jobs";
import type { Sql } from "@/lib/db/sql";
import { alertLeasesEnding, createMissingRentCharges } from "@/lib/leases/jobs";
import { siteUrl } from "@/lib/env";
import { sendHrReminders } from "@/lib/hr/jobs";
import { checkKpiAlerts } from "@/lib/kpi/alerts";
import { writeOccupancySnapshot } from "@/lib/kpi/snapshot";
import { emailWeeklySummary } from "@/lib/kpi/weekly";
import { getEmailProvider } from "@/lib/notify/email";
import type { NotifyDeps } from "@/lib/notify/notify";
import { getPaymentGateway } from "@/lib/payments/gateway";
import { expireUnpaidOrders } from "@/lib/payments/jobs";
import { retryPendingRefunds } from "@/lib/payments/refunds";

/**
 * The scheduled route's jobs, in the fixed order of SPEC §8.3. A build step
 * adds a job by registering a function under its name in JOBS; where it runs
 * in the sequence is decided here, not by the order of registration.
 *
 * Every job must be safe to run twice, and correct at any frequency (the
 * route runs daily on the current plan, hourly on a larger one).
 */
export const JOB_ORDER = [
  "expire_unpaid_orders", //         1. rules 29, 43   (build step 12/13)
  "expire_holds", //                 2. rules 50, 34   (step 8: staff holds; step 13: refunds)
  "retry_pending_refunds", //        3.                (step 12)
  "create_missing_rent_charges", //  4. rule 15        (step 9)
  "add_late_fees", //                5. rule 39        (step 10)
  "send_payment_reminders", //       6. rule 40        (step 10)
  "alert_leases_ending", //          7.                (step 9)
  "send_hr_reminders", //            8.                (steps 19–21)
  "write_occupancy_snapshot", //     9. rule 71        (step 22)
  "check_kpi_alerts", //            10. rule 79        (step 23)
  "email_weekly_summary", //        11. rule 81        (step 23)
] as const;

export type JobName = (typeof JOB_ORDER)[number];

export type JobContext = {
  /** The moment this run started; jobs derive the Manila date from it. */
  now: Date;
  /** Privileged database connection, made on first use. */
  sql?: () => Sql;
};

export type Job = (context: JobContext) => Promise<void>;
export type JobRegistry = Partial<Record<JobName, Job>>;

function database(context: JobContext): Sql {
  if (!context.sql) throw new Error("This job needs the database connection.");
  return context.sql();
}

const notifyDeps = (): NotifyDeps => ({ email: getEmailProvider(), siteUrl: siteUrl() });

/** Each job arrives with the build step that owns its rule. */
export const JOBS: JobRegistry = {
  expire_unpaid_orders: async (context) => {
    await expireUnpaidOrders(database(context), context.now, getPaymentGateway(), notifyDeps());
  },
  expire_holds: async (context) => {
    await expireHolds(database(context), context.now, notifyDeps());
  },
  retry_pending_refunds: async (context) => {
    await retryPendingRefunds(database(context), getPaymentGateway(), notifyDeps());
  },
  create_missing_rent_charges: async (context) => {
    await createMissingRentCharges(database(context));
  },
  add_late_fees: async (context) => {
    await addLateFees(database(context), context.now, notifyDeps());
  },
  send_payment_reminders: async (context) => {
    await sendPaymentReminders(database(context), context.now, notifyDeps());
  },
  alert_leases_ending: async (context) => {
    await alertLeasesEnding(database(context), context.now, notifyDeps());
  },
  send_hr_reminders: async (context) => {
    await sendHrReminders(database(context), context.now, notifyDeps());
  },
  write_occupancy_snapshot: async (context) => {
    await writeOccupancySnapshot(database(context));
  },
  check_kpi_alerts: async (context) => {
    await checkKpiAlerts(database(context), context.now, notifyDeps());
  },
  email_weekly_summary: async (context) => {
    await emailWeeklySummary(database(context), context.now, notifyDeps());
  },
};

export function registeredJobs(registry: JobRegistry = JOBS): JobName[] {
  return JOB_ORDER.filter((name) => registry[name] !== undefined);
}

export type RunResult = {
  ok: boolean;
  ran: JobName[];
  failed: JobName[];
  /** In the order list but not built yet. */
  pending: JobName[];
};

/**
 * Runs the registered jobs one after another, in order. A job that throws is
 * recorded by name and the rest still run. Error text is not returned or
 * logged: it can hold personal data.
 */
export async function runJobs(registry: JobRegistry, context: JobContext): Promise<RunResult> {
  const result: RunResult = { ok: true, ran: [], failed: [], pending: [] };
  for (const name of JOB_ORDER) {
    const job = registry[name];
    if (!job) {
      result.pending.push(name);
      continue;
    }
    try {
      await job(context);
      result.ran.push(name);
    } catch {
      result.ok = false;
      result.failed.push(name);
    }
  }
  return result;
}
