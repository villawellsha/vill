import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/cron/route";
import { JOB_ORDER, registeredJobs, runJobs, type JobName, type JobRegistry } from "@/lib/cron/jobs";

afterEach(() => {
  vi.unstubAllEnvs();
});

const call = (authorization?: string) =>
  GET(new Request("http://localhost/api/cron", { headers: authorization ? { authorization } : {} }));

describe("/api/cron", () => {
  it("refuses a request with no secret", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret-value");
    const response = await call();
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ ok: false, error: "unauthorized" });
  });

  it("refuses a wrong secret, a secret without Bearer, and a secret of another length", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret-value");
    for (const header of ["Bearer wrong-value!", "s3cret-value", "Bearer s3cret-valu", "Bearer s3cret-value-and-more", "Basic s3cret-value", "Bearer "]) {
      expect((await call(header)).status, header).toBe(401);
    }
  });

  it("refuses everything when CRON_SECRET is not set, and says the route is not configured", async () => {
    vi.stubEnv("CRON_SECRET", "");
    for (const header of [undefined, "Bearer ", "Bearer undefined", "Bearer null"]) {
      const response = await call(header);
      expect(response.status, String(header)).toBe(503);
      expect(await response.json()).toEqual({ ok: false, error: "not_configured" });
    }
  });

  it("with the right secret, runs the job list; with no database connection each job is reported as failed, by name only", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret-value");
    vi.stubEnv("DATABASE_URL", "");
    const response = await call("Bearer s3cret-value");
    expect(response.status).toBe(500);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();
    expect(body).toMatchObject({ ok: false, ran: [], failed: registeredJobs() });
    expect([...body.failed, ...body.pending].sort()).toEqual([...JOB_ORDER].sort());
  });
});

describe("the job list", () => {
  it("has the eleven jobs of SPEC §8.3, in that order", () => {
    expect(JOB_ORDER).toEqual([
      "expire_unpaid_orders",
      "expire_holds",
      "retry_pending_refunds",
      "create_missing_rent_charges",
      "add_late_fees",
      "send_payment_reminders",
      "alert_leases_ending",
      "send_hr_reminders",
      "write_occupancy_snapshot",
      "check_kpi_alerts",
      "email_weekly_summary",
    ]);
  });

  it("the jobs built so far are registered: orders and refunds (step 12, rules 29, 36), holds (step 8, rule 50), rent charges and lease alerts (step 9, rule 15), late fees and reminders (step 10, rules 39, 40), HR reminders (steps 19 to 21), the occupancy snapshot (step 22, rule 71), KPI alerts and the weekly summary (step 23, rules 79, 81): all eleven", () => {
    expect(registeredJobs()).toEqual([
      "expire_unpaid_orders",
      "expire_holds",
      "retry_pending_refunds",
      "create_missing_rent_charges",
      "add_late_fees",
      "send_payment_reminders",
      "alert_leases_ending",
      "send_hr_reminders",
      "write_occupancy_snapshot",
      "check_kpi_alerts",
      "email_weekly_summary",
    ]);
  });

  it("runs registered jobs in the fixed order, whatever order they were registered in", async () => {
    const order: JobName[] = [];
    const registry: JobRegistry = {
      check_kpi_alerts: async () => void order.push("check_kpi_alerts"),
      expire_unpaid_orders: async () => void order.push("expire_unpaid_orders"),
      add_late_fees: async () => void order.push("add_late_fees"),
    };
    const result = await runJobs(registry, { now: new Date("2026-12-19T00:00:00Z") });
    expect(order).toEqual(["expire_unpaid_orders", "add_late_fees", "check_kpi_alerts"]);
    expect(result.ran).toEqual(order);
    expect(result.ok).toBe(true);
    expect(result.pending).toHaveLength(8);
  });

  it("a failing job is reported and does not stop the jobs after it", async () => {
    const order: JobName[] = [];
    const registry: JobRegistry = {
      expire_unpaid_orders: async () => {
        throw new Error("tenant ana@example.test could not be charged");
      },
      expire_holds: async () => void order.push("expire_holds"),
    };
    const result = await runJobs(registry, { now: new Date() });
    expect(order).toEqual(["expire_holds"]);
    expect(result.ok).toBe(false);
    expect(result.ran).toEqual(["expire_holds"]);
    // The name of the job only: error text can hold personal data and stays out of the response.
    expect(result.failed).toEqual(["expire_unpaid_orders"]);
    expect(JSON.stringify(result)).not.toMatch(/ana@example/);
  });
});
