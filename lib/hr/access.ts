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
];

export function hrLinks(viewer: Viewer): HrLink[] {
  const powers = hrPowers(viewer);
  return HR_LINKS.filter((link) => link.allows(powers)).map(({ href, label }) => ({ href, label }));
}

/** Staff self-service, in the order of SPEC §6.4. Later build steps add their screens here. */
export const STAFF_LINKS: HrLink[] = [
  { href: "/staff", label: "Overview" },
  { href: "/staff/documents", label: "My documents" },
];
