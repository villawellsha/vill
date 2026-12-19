import type { Viewer } from "@/lib/auth/access";

/**
 * What a person may do on the HR screens (SPEC §4). Pure, so it is tested
 * without a browser. The admin holds every hr_role. This only decides what a
 * screen offers: the database functions and row policies are what refuse.
 */
export type HrPowers = {
  /** Employee records, private details (read and change), documents, schedules, leave, attendance. */
  hr: boolean;
  /** Compensation, pay periods, locking, the export; reads private details. */
  payroll: boolean;
  /** Approves corrections, overtime and leave for the people who report to them. */
  supervisor: boolean;
  /** Rule 55: may read private details. */
  readsPrivate: boolean;
};

export function hrPowers(viewer: Viewer): HrPowers {
  const admin = viewer.role === "admin";
  const hr = admin || viewer.hrRole === "hr";
  const payroll = admin || viewer.hrRole === "payroll";
  return { hr, payroll, supervisor: admin || viewer.hrRole === "supervisor", readsPrivate: hr || payroll };
}

export type HrLink = { href: string; label: string };

type Entry = HrLink & { allows: (powers: HrPowers) => boolean };

const everyone = () => true;

/** The HR back office, in the order of SPEC §6.5. Later build steps add their screens here. */
const HR_LINKS: Entry[] = [
  { href: "/admin/hr", label: "Overview", allows: everyone },
  { href: "/admin/hr/employees", label: "Employees", allows: everyone },
  { href: "/admin/hr/shifts", label: "Shifts and settings", allows: everyone },
  { href: "/admin/hr/schedules", label: "Schedules", allows: everyone },
  { href: "/admin/hr/holidays", label: "Holidays", allows: everyone },
  { href: "/admin/hr/attendance", label: "Attendance", allows: everyone },
  // Corrections and overtime are decided by a supervisor or HR; payroll only reads attendance.
  { href: "/admin/hr/requests", label: "Corrections and overtime", allows: (powers) => powers.hr || powers.supervisor },
  { href: "/admin/hr/leave", label: "Leave", allows: everyone },
  { href: "/admin/hr/periods", label: "Pay periods", allows: (powers) => powers.hr || powers.payroll },
  // Rule 73: payroll cost is recorded and read by payroll and the admin only.
  { href: "/admin/hr/payroll-cost", label: "Payroll cost", allows: (powers) => powers.payroll },
];

export function hrLinks(viewer: Viewer): HrLink[] {
  const powers = hrPowers(viewer);
  return HR_LINKS.filter((link) => link.allows(powers)).map(({ href, label }) => ({ href, label }));
}

/** Staff self-service, in the order of SPEC §6.4. Later build steps add their screens here. */
export const STAFF_LINKS: HrLink[] = [
  { href: "/staff", label: "Clock in and out" },
  { href: "/staff/schedule", label: "My schedule" },
  { href: "/staff/attendance", label: "My attendance" },
  { href: "/staff/overtime", label: "Overtime" },
  { href: "/staff/leave", label: "My leave" },
  { href: "/staff/documents", label: "My documents" },
];
