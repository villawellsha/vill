import { all, get, run, transaction, type Db } from "./db-core";
import { addDays, dayOfWeek, eachDate, manilaToday, toMinutes, workDatesBetween } from "./dates";

const pad = (n: number) => String(n).padStart(2, "0");
const hhmm = (mins: number) => `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`;

const FIXED_HOLIDAYS: [string, string][] = [
  ["01-01", "New Year's Day"],
  ["04-09", "Araw ng Kagitingan"],
  ["05-01", "Labor Day"],
  ["06-12", "Independence Day"],
  ["08-21", "Ninoy Aquino Day"],
  ["11-01", "All Saints' Day"],
  ["11-30", "Bonifacio Day"],
  ["12-08", "Feast of the Immaculate Conception"],
  ["12-25", "Christmas Day"],
  ["12-30", "Rizal Day"],
  ["12-31", "Last Day of the Year"],
];

type SeedEmployee = {
  first: string;
  middle: string | null;
  last: string;
  dept: string;
  position: string;
  schedule: "Regular" | "Early";
  hiredDaysAgo: number;
  status: "probationary" | "regular" | "resigned";
  salary: number; // pesos
  birthdayThisMonth?: boolean;
};

const PEOPLE: SeedEmployee[] = [
  { first: "Maria Clara", middle: "Lopez", last: "Santos", dept: "Admin", position: "HR Officer", schedule: "Regular", hiredDaysAgo: 1650, status: "regular", salary: 38000, birthdayThisMonth: true },
  { first: "Jose", middle: "Mercado", last: "Reyes", dept: "Operations", position: "Operations Manager", schedule: "Early", hiredDaysAgo: 2100, status: "regular", salary: 62000 },
  { first: "Ana", middle: "Marie", last: "Dela Cruz", dept: "Operations", position: "Operations Associate", schedule: "Early", hiredDaysAgo: 720, status: "regular", salary: 24000 },
  { first: "Juan Miguel", middle: "Torres", last: "Garcia", dept: "Sales", position: "Sales Manager", schedule: "Regular", hiredDaysAgo: 1380, status: "regular", salary: 58000 },
  { first: "Liza", middle: "Navarro", last: "Bautista", dept: "Sales", position: "Sales Associate", schedule: "Regular", hiredDaysAgo: 410, status: "regular", salary: 26000, birthdayThisMonth: true },
  { first: "Ramon", middle: null, last: "Villanueva", dept: "Operations", position: "Operations Associate", schedule: "Early", hiredDaysAgo: 95, status: "probationary", salary: 21000 },
  { first: "Carmela", middle: "Rivera", last: "Mendoza", dept: "Admin", position: "Accountant", schedule: "Regular", hiredDaysAgo: 980, status: "regular", salary: 42000 },
  { first: "Paolo", middle: "Enrique", last: "Aquino", dept: "Sales", position: "Sales Associate", schedule: "Regular", hiredDaysAgo: 60, status: "probationary", salary: 23000 },
  { first: "Josefina", middle: "Salazar", last: "Ramos", dept: "Admin", position: "Admin Assistant", schedule: "Regular", hiredDaysAgo: 540, status: "regular", salary: 22000 },
  { first: "Niño", middle: "Gabriel", last: "Peñaflor", dept: "Operations", position: "Operations Associate", schedule: "Regular", hiredDaysAgo: 300, status: "regular", salary: 23500 },
  { first: "Grace", middle: "Anne", last: "Tolentino", dept: "Sales", position: "Sales Associate", schedule: "Regular", hiredDaysAgo: 45, status: "probationary", salary: 22500 },
  { first: "Benjie", middle: "Cruz", last: "Castillo", dept: "Operations", position: "Operations Associate", schedule: "Early", hiredDaysAgo: 800, status: "resigned", salary: 22000 },
];

/** Small repeatable random number generator, so every seed looks the same. */
function rng(seedValue: number) {
  let s = seedValue;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

/**
 * Loads the demo data. Every date is relative to `today` (Manila).
 * Works on any database, including an in-memory one for tests.
 */
export function seed(db: Db, today: string = manilaToday()): void {
  transaction(db, () => {
    const now = new Date().toISOString();
    const year = Number(today.slice(0, 4));
    const month = today.slice(5, 7);

    for (const y of [year, year + 1]) {
      for (const [md, name] of FIXED_HOLIDAYS) {
        run(db, "INSERT OR IGNORE INTO holidays (date, name) VALUES (?, ?)", `${y}-${md}`, name);
      }
    }
    // Attendance below reaches back 30 days, which can cross into last year.
    const holidays = new Set(all<{ date: string }>(db, "SELECT date FROM holidays").map((h) => h.date));
    for (const [md] of FIXED_HOLIDAYS) holidays.add(`${year - 1}-${md}`);

    const deptId: Record<string, number> = {};
    for (const name of ["Operations", "Sales", "Admin"]) {
      deptId[name] = run(db, "INSERT INTO departments (name) VALUES (?)", name).id;
    }
    const posId: Record<string, number> = {};
    for (const title of ["Operations Manager", "Operations Associate", "Sales Manager", "Sales Associate", "HR Officer", "Accountant", "Admin Assistant"]) {
      posId[title] = run(db, "INSERT INTO positions (title) VALUES (?)", title).id;
    }
    const schedules = {
      Regular: { id: 0, in: "09:00", out: "18:00", days: [1, 2, 3, 4, 5] },
      Early: { id: 0, in: "07:00", out: "16:00", days: [1, 2, 3, 4, 5, 6] },
    };
    schedules.Regular.id = run(db, "INSERT INTO schedules (name, time_in, time_out, work_days, is_default) VALUES ('Regular', '09:00', '18:00', '[1,2,3,4,5]', 1)").id;
    schedules.Early.id = run(db, "INSERT INTO schedules (name, time_in, time_out, work_days, is_default) VALUES ('Early', '07:00', '16:00', '[1,2,3,4,5,6]', 0)").id;

    const leaveType = {
      vacation: run(db, "INSERT INTO leave_types (name, annual_credits, paid, active) VALUES ('Vacation Leave', 15, 1, 1)").id,
      sick: run(db, "INSERT INTO leave_types (name, annual_credits, paid, active) VALUES ('Sick Leave', 15, 1, 1)").id,
      unpaid: run(db, "INSERT INTO leave_types (name, annual_credits, paid, active) VALUES ('Leave without pay', NULL, 0, 1)").id,
    };

    // ── Employees ───────────────────────────────────────────────────────────
    const emp: { id: number; hired: string; separated: string | null; sched: typeof schedules.Regular }[] = [];
    PEOPLE.forEach((p, i) => {
      const n = i + 1;
      const hired = addDays(today, -p.hiredDaysAgo);
      const separated = p.status === "resigned" ? addDays(today, -14) : null;
      const birthYear = 1975 + ((i * 5) % 24);
      const birth = p.birthdayThisMonth
        ? `${birthYear}-${month}-${pad(5 + i * 3)}`
        : `${birthYear}-${pad(((Number(month) + 2 + i) % 12) + 1)}-${pad(3 + i * 2)}`;
      const sched = schedules[p.schedule];
      const id = run(
        db,
        `INSERT INTO employees (employee_no, first_name, middle_name, last_name, birth_date, email, mobile, address,
           position_id, department_id, schedule_id, date_hired, date_separated, employment_status, base_monthly_salary,
           sss_no, philhealth_no, pagibig_no, tin, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        `EMP-${String(n).padStart(4, "0")}`,
        p.first,
        p.middle,
        p.last,
        birth,
        `${p.first.split(" ")[0]}.${p.last.replace(/\s+/g, "")}`.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "") + "@example.com",
        `0917${String(1000000 + n * 104729).slice(0, 7)}`,
        `${10 + n * 7} Mabini St., Quezon City`,
        posId[p.position],
        deptId[p.dept],
        sched.id,
        hired,
        separated,
        p.status,
        p.salary * 100,
        `34${String(1000000 + n * 31337).padStart(7, "0")}${n % 10}`,
        `12${String(100000000 + n * 7654321).padStart(9, "0")}${(n * 3) % 10}`,
        `1211${String(10000000 + n * 2468135).padStart(8, "0")}`,
        `${String(100000000 + n * 12345678).slice(0, 9)}000`,
        now,
        now,
      ).id;
      emp.push({ id, hired, separated, sched });
      run(db, "INSERT INTO salary_history (employee_id, effective_date, monthly_salary, note) VALUES (?, ?, ?, 'Starting salary')", id, hired, p.salary * 100);
      run(db, "INSERT INTO position_history (employee_id, effective_date, position_id, department_id, note) VALUES (?, ?, ?, ?, 'Hired')", id, hired, posId[p.position], deptId[p.dept]);
    });

    // Salary history: three people started lower and received one increase.
    for (const [index, startPesos, daysAgo] of [[0, 32000, 400], [3, 50000, 365], [6, 36000, 200]] as const) {
      run(db, "UPDATE salary_history SET monthly_salary = ? WHERE employee_id = ?", startPesos * 100, emp[index].id);
      run(db, "INSERT INTO salary_history (employee_id, effective_date, monthly_salary, note) VALUES (?, ?, ?, 'Annual increase')", emp[index].id, addDays(today, -daysAgo), PEOPLE[index].salary * 100);
    }
    // Position history: two people were promoted.
    for (const [index, fromTitle, daysAgo] of [[1, "Operations Associate", 900], [3, "Sales Associate", 700]] as const) {
      run(db, "UPDATE position_history SET position_id = ? WHERE employee_id = ?", posId[fromTitle], emp[index].id);
      run(db, "INSERT INTO position_history (employee_id, effective_date, position_id, department_id, note) VALUES (?, ?, ?, ?, 'Promotion')", emp[index].id, addDays(today, -daysAgo), posId[PEOPLE[index].position], deptId[PEOPLE[index].dept]);
    }
    run(db, "INSERT INTO documents (employee_id, file_name, note, added_at) VALUES (?, 'Employment contract.pdf', 'Signed copy in the 201 file', ?)", emp[0].id, now);
    run(db, "INSERT INTO documents (employee_id, file_name, note, added_at) VALUES (?, 'NBI clearance.pdf', NULL, ?)", emp[0].id, now);

    // ── Leave requests ──────────────────────────────────────────────────────
    const workDates = (e: (typeof emp)[number], from: string, to: string) => workDatesBetween(from, to, e.sched.days, holidays);
    /** The first `count` working dates on or after `start`. */
    const nextWorkDates = (e: (typeof emp)[number], start: string, count: number) => {
      const out: string[] = [];
      for (let d = start; out.length < count; d = addDays(d, 1)) {
        if (e.sched.days.includes(dayOfWeek(d)) && !holidays.has(d)) out.push(d);
      }
      return out;
    };
    const noAttendance = new Set<string>(); // `${employeeId}|${date}` with no record
    const fileLeave = (
      e: (typeof emp)[number],
      typeId: number,
      from: string,
      to: string,
      status: "pending" | "approved" | "denied",
      reason: string,
      note: string | null = null,
    ) => {
      const dates = workDates(e, from, to);
      run(
        db,
        `INSERT INTO leave_requests (employee_id, leave_type_id, date_from, date_to, days, reason, status, decision_note, filed_at, decided_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        e.id, typeId, from, to, dates.length, reason, status, note, now, status === "pending" ? null : now,
      );
      if (status === "approved") dates.forEach((d) => noAttendance.add(`${e.id}|${d}`));
      return dates;
    };

    // Approved, covering today (wide enough to always include a working day).
    fileLeave(emp[2], leaveType.vacation, addDays(today, -2), addDays(today, 3), "approved", "Family trip to the province");
    const sickDates = nextWorkDates(emp[4], addDays(today, -13), 2);
    fileLeave(emp[4], leaveType.sick, sickDates[0], sickDates[1], "approved", "Flu, with medical certificate");
    const unpaidDate = nextWorkDates(emp[9], addDays(today, -21), 1)[0];
    fileLeave(emp[9], leaveType.unpaid, unpaidDate, unpaidDate, "approved", "Personal errand");
    // Pending: one in the future, one for a recent day the person was out.
    const futureDates = nextWorkDates(emp[6], addDays(today, 10), 3);
    fileLeave(emp[6], leaveType.vacation, futureDates[0], futureDates[2], "pending", "Out-of-town wedding");
    const recentDate = nextWorkDates(emp[8], addDays(today, -6), 1)[0];
    if (recentDate < today) noAttendance.add(`${emp[8].id}|${recentDate}`);
    fileLeave(emp[8], leaveType.sick, recentDate, recentDate, "pending", "Fever");
    const deniedDate = nextWorkDates(emp[7], addDays(today, -9), 1)[0];
    fileLeave(emp[7], leaveType.vacation, deniedDate, deniedDate, "denied", "Personal day", "Month-end sales push; please pick another date.");

    // ── Attendance: 30 days up to yesterday ─────────────────────────────────
    // A couple of plain absences, and one day with no time-out.
    const absences = [
      [emp[5], nextWorkDates(emp[5], addDays(today, -17), 1)[0]],
      [emp[10], nextWorkDates(emp[10], addDays(today, -10), 1)[0]],
    ] as const;
    absences.forEach(([e, d]) => noAttendance.add(`${e.id}|${d}`));

    const random = rng(20240117);
    let incompleteDone = false;
    const days = eachDate(addDays(today, -30), addDays(today, -1));
    const insert = db.prepare(
      "INSERT INTO attendance (employee_id, date, time_in, time_out, late_mins, undertime_mins, source, note, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'manual', ?, ?)",
    );
    for (const date of days.slice().reverse()) {
      emp.forEach((e, index) => {
        const roll = random();
        const jitter = random();
        if (date < e.hired || (e.separated && date > e.separated)) return;
        if (!e.sched.days.includes(dayOfWeek(date)) || holidays.has(date)) return;
        if (noAttendance.has(`${e.id}|${date}`)) return;

        const start = toMinutes(e.sched.in);
        const end = toMinutes(e.sched.out);
        let timeIn = start - Math.floor(jitter * 12);
        let timeOut: number | null = end + Math.floor(jitter * 25);
        let note: string | null = null;
        if (roll < 0.1) timeIn = start + 3 + Math.floor(jitter * 40); // late
        else if (roll < 0.15) timeOut = end - 10 - Math.floor(jitter * 50); // undertime
        if (!incompleteDone && index === 3) {
          timeOut = null; // forgot to time out
          note = "No time-out recorded";
          incompleteDone = true;
        }
        insert.run(
          e.id,
          date,
          hhmm(timeIn),
          timeOut === null ? null : hhmm(timeOut),
          Math.max(0, timeIn - start),
          timeOut === null ? null : Math.max(0, end - timeOut),
          note,
          now,
        );
      });
    }

    run(db, "INSERT INTO audit_log (at, action, entity, entity_id, summary) VALUES (?, 'seed', 'database', NULL, 'Demo data loaded')", now);
  });
}

/** True when the database has no employees and no reference data yet. */
export function isEmpty(db: Db): boolean {
  return (get<{ n: number }>(db, "SELECT COUNT(*) AS n FROM employees")?.n ?? 0) === 0;
}
