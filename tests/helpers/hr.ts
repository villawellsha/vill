import type { Actor, Cast, TestDb } from "./db";

/** Fixtures for the HR tests. Every name and figure here is made up for the test. */

export type HrCast = Cast & {
  hr: { id: string };
  payroll: { id: string };
  supervisor: { id: string };
  /** A second employee login, to prove a colleague is refused. */
  colleague: { id: string };
};

/** The five roles of createCast(), plus one login per hr_role. None of the HR logins is office staff. */
export async function createHrCast(db: TestDb, cast: Cast): Promise<HrCast> {
  return {
    ...cast,
    hr: { id: await db.createUser("hr@example.test", { role: "employee", hrRole: "hr" }) },
    payroll: { id: await db.createUser("payroll@example.test", { role: "employee", hrRole: "payroll" }) },
    supervisor: { id: await db.createUser("supervisor@example.test", { role: "employee", hrRole: "supervisor" }) },
    colleague: { id: await db.createUser("colleague@example.test", { role: "employee" }) },
  };
}

export const hrKit = (db: TestDb, cast: HrCast) => {
  const call = <T = Record<string, unknown>>(actor: Actor, text: string, params: unknown[] = []) => db.as(actor, (run) => run<T>(text, params));
  const one = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) => (await db.sql.query<T>(text, params))[0];
  let counter = 0;

  /** An employee record made by HR. `login` links it to that login as the operator would (no role change). */
  async function employee(options: { name?: string; supervisor?: string | null; login?: { id: string }; property?: string | null } = {}): Promise<string> {
    counter += 1;
    const [{ id }] = await call<{ id: string }>(cast.hr, "select rentals.save_employee(null, $1, $2, 'Test position', $3, $4, date '2026-01-05', null, 'active') as id", [
      `T-${counter}`, options.name ?? `Test Employee ${counter}`, options.property ?? null, options.supervisor ?? null,
    ]);
    if (options.login) await db.sql.query("update rentals.employees set profile_id = $2 where id = $1", [id, options.login.id]);
    return id;
  }

  /**
   * The usual team: the supervisor's own record, one employee who reports to
   * them (the `employee` login), and a colleague who does not.
   */
  async function team() {
    const boss = await employee({ name: "Test Supervisor", login: cast.supervisor });
    const worker = await employee({ name: "Test Worker", supervisor: boss, login: cast.employee });
    const other = await employee({ name: "Test Colleague", login: cast.colleague });
    return { boss, worker, other };
  }

  return { call, one, employee, team };
};

/** The Manila calendar date `offset` days from today (negative: in the past), as YYYY-MM-DD. */
export function manilaDay(offset = 0): string {
  const now = new Date(Date.now() + offset * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** A Manila wall-clock time on a date, as the instant it is. Manila is UTC+8 all year. */
export function manilaInstant(date: string, time: string): string {
  return new Date(`${date}T${time}:00+08:00`).toISOString();
}

/** `date` moved by `days`, as YYYY-MM-DD. */
export function plusDays(date: string, days: number): string {
  const at = new Date(`${date}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

/**
 * A Monday at least three days ahead such that the four weeks from it stay in
 * one calendar year (a leave request may not cross a year, and a pay period
 * test wants whole weeks). Near the end of a year it is the first Monday of
 * the next one.
 */
export function comingMonday(): string {
  let day = manilaDay(3);
  while (new Date(`${day}T00:00:00Z`).getUTCDay() !== 1) day = plusDays(day, 1);
  if (plusDays(day, 27).slice(0, 4) !== day.slice(0, 4)) {
    day = `${Number(day.slice(0, 4)) + 1}-01-01`;
    while (new Date(`${day}T00:00:00Z`).getUTCDay() !== 1) day = plusDays(day, 1);
  }
  return day;
}
