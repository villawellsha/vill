import type { Sql } from "@/lib/db/sql";
import { notify, type NotifyDeps } from "@/lib/notify/notify";

/**
 * Scheduled job 8 (SPEC §8.3): HR reminders. One message per request and per
 * person who can decide it, however often the job runs (the de-duplication
 * key of notify()). A message says only that something is waiting: never who
 * asked, the dates, the times or the reason.
 */

type Waiting = { id: string; employee_id: string };

/**
 * Who can decide a request of this employee: the supervisor they report to
 * (when that login holds hr_role supervisor), everyone with hr_role hr, and
 * the admins. Never the employee themself.
 */
async function deciders(sql: Sql, employeeId: string): Promise<string[]> {
  const rows = await sql.query<{ id: string }>(
    `select p.id
     from rentals.profiles p
     where (p.role = 'admin' or p.hr_role = 'hr'
            or (p.hr_role = 'supervisor' and p.id = (
                  select s.profile_id from rentals.employees e join rentals.employees s on s.id = e.supervisor_id where e.id = $1)))
       and p.id is distinct from (select e.profile_id from rentals.employees e where e.id = $1)
     order by p.id`,
    [employeeId],
  );
  return rows.map((row) => row.id);
}

async function remind(sql: Sql, deps: NotifyDeps, table: string, key: string, title: string, body: string, link: string): Promise<number> {
  const waiting = await sql.query<Waiting>(`select id, employee_id from rentals.${table} where status = 'pending' order by created_at, id`);
  let written = 0;
  for (const request of waiting) {
    for (const userId of await deciders(sql, request.employee_id)) {
      const result = await notify(sql, { userId, kind: "hr.pending", title, body, link, dedupeKey: `hr:${key}:${request.id}:pending` }, deps);
      if (result.status === "created") written += 1;
    }
  }
  return written;
}

/**
 * A pay period whose last day has passed and that is still open is ready for
 * review: HR, payroll and the admins are told, once per period.
 */
async function remindPeriods(sql: Sql, deps: NotifyDeps): Promise<number> {
  const periods = await sql.query<{ id: string }>(
    "select id from rentals.pay_periods where status = 'open' and end_date < rentals.manila_today() order by start_date",
  );
  if (periods.length === 0) return 0;
  const people = await sql.query<{ id: string }>("select id from rentals.profiles where role = 'admin' or hr_role in ('hr', 'payroll') order by id");
  let written = 0;
  for (const period of periods) {
    for (const person of people) {
      const result = await notify(
        sql,
        { userId: person.id, kind: "hr.period_ready", title: "A pay period is ready for review", body: "A pay period has ended. Review it, then lock it to make the payroll inputs.", link: "/admin/hr/periods", dedupeKey: `hr:period:${period.id}:ready` },
        deps,
      );
      if (result.status === "created") written += 1;
    }
  }
  return written;
}

/** Returns how many reminders were newly written. Running it again writes none. */
export async function sendHrReminders(sql: Sql, _now: Date, deps: NotifyDeps): Promise<number> {
  let written = 0;
  written += await remind(sql, deps, "attendance_corrections", "correction", "An attendance correction is waiting", "An attendance correction is waiting for a decision.", "/admin/hr/requests");
  written += await remind(sql, deps, "overtime_requests", "overtime", "An overtime request is waiting", "An overtime request is waiting for a decision.", "/admin/hr/requests");
  written += await remind(sql, deps, "leave_requests", "leave", "A leave request is waiting", "A leave request is waiting for a decision.", "/admin/hr/leave");
  written += await remindPeriods(sql, deps);
  return written;
}
