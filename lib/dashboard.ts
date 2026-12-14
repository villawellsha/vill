import { all, get, type Db } from "./db-core";

export type DashboardData = {
  headcount: number;
  byDepartment: { name: string; n: number }[];
  onLeaveToday: { id: number; first_name: string; middle_name: string | null; last_name: string; type_name: string; date_from: string; date_to: string }[];
  pending: { id: number; employee_id: number; first_name: string; middle_name: string | null; last_name: string; type_name: string; date_from: string; date_to: string; days: number }[];
  birthdays: { id: number; first_name: string; middle_name: string | null; last_name: string; birth_date: string }[];
  lateToday: { id: number; first_name: string; middle_name: string | null; last_name: string; time_in: string; late_mins: number }[];
};

/** Everything on the dashboard. Resigned employees are left out of all of it. */
export async function dashboardData(db: Db, today: string): Promise<DashboardData> {
  const active = "e.employment_status <> 'resigned'";
  return {
    headcount: (await get<{ n: number }>(db, `SELECT COUNT(*)::int AS n FROM employees e WHERE ${active}`))?.n ?? 0,
    byDepartment: await all(db, `SELECT d.name, COUNT(*)::int AS n FROM employees e JOIN departments d ON d.id = e.department_id WHERE ${active} GROUP BY d.id, d.name ORDER BY d.name, d.id`),
    // Approved leave covering today, unless the person has clocked in (present wins).
    onLeaveToday: await all(
      db,
      `SELECT e.id, e.first_name, e.middle_name, e.last_name, t.name AS type_name, l.date_from, l.date_to
       FROM leave_requests l JOIN employees e ON e.id = l.employee_id JOIN leave_types t ON t.id = l.leave_type_id
       WHERE l.status = 'approved' AND l.date_from <= $1 AND l.date_to >= $1 AND ${active}
         AND NOT EXISTS (SELECT 1 FROM attendance a WHERE a.employee_id = e.id AND a.date = $1 AND a.time_in IS NOT NULL)
       ORDER BY e.last_name, e.first_name, e.id`,
      today,
    ),
    pending: await all(
      db,
      `SELECT l.id, l.employee_id, e.first_name, e.middle_name, e.last_name, t.name AS type_name, l.date_from, l.date_to, l.days
       FROM leave_requests l JOIN employees e ON e.id = l.employee_id JOIN leave_types t ON t.id = l.leave_type_id
       WHERE l.status = 'pending' AND ${active} ORDER BY l.date_from, l.id`,
    ),
    birthdays: await all(
      db,
      `SELECT e.id, e.first_name, e.middle_name, e.last_name, e.birth_date FROM employees e
       WHERE ${active} AND e.birth_date IS NOT NULL AND substr(e.birth_date, 6, 2) = $1 ORDER BY substr(e.birth_date, 9, 2), e.last_name, e.id`,
      today.slice(5, 7),
    ),
    lateToday: await all(
      db,
      `SELECT e.id, e.first_name, e.middle_name, e.last_name, a.time_in, a.late_mins FROM attendance a JOIN employees e ON e.id = a.employee_id
       WHERE a.date = $1 AND a.late_mins > 0 AND ${active} ORDER BY a.late_mins DESC, e.last_name, e.id`,
      today,
    ),
  };
}
