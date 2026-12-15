// Shared by the suite tests: this app's endpoints on an in-memory database,
// called the way a neighbouring app would call them (signed requests).
import type { Db } from "@/lib/db-core";
import { readSuiteConfig } from "@/lib/suite/config";
import { signedHeaders } from "@/lib/suite/signing";
import { defineSuite, type Suite } from "@/lib/suite/suite";
import type { SuiteApp } from "@/lib/suite/types";
import { suiteDb } from "@/lib/suite-db";

export const SUITE_ENV = {
  NODE_ENV: "test",
  SUITE_SECRET: "suite-request-secret-for-tests-01234567",
  SUITE_SESSION_SECRET: "suite-session-secret-for-tests-abcdefgh",
};

/** Noon in Manila on tests/helpers TODAY (Wed 15 July 2026). */
export const NOON = "2026-07-15T04:00:00.000Z";

export function testSuite(db: Db, now: string = NOON): Suite {
  return defineSuite({ app: "hr", version: "0.1.0", db: () => suiteDb(db), env: SUITE_ENV, now: () => new Date(now), schedule: () => {} });
}

/** A GET signed as `caller`. `secret` lets a test sign with the wrong one. */
export async function signedGet(caller: SuiteApp, path: string, now: string = NOON, secret: string = SUITE_ENV.SUITE_SECRET): Promise<Request> {
  const rt = { config: readSuiteConfig(caller, { ...SUITE_ENV, SUITE_SECRET: secret }), now: () => new Date(now) };
  return new Request(`https://hr.test${path}`, { headers: await signedHeaders(rt, { method: "GET", path, body: "" }) });
}

export const approvedLeave = (db: Db, employeeId: number, typeId: number, from: string, to: string, status = "approved") =>
  db.run(
    `INSERT INTO leave_requests (employee_id, leave_type_id, date_from, date_to, days, reason, status, filed_at)
     VALUES ($1, $2, $3, $4, 1, 'Private reason: clinic visit', $5, 'now')`,
    [employeeId, typeId, from, to, status],
  );
