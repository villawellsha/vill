import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { EmptyState, Table, Td, Th } from "@/components/ui/table";
import { formatDate, formatTimestamp, manilaToday, weekdayShort } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { getSetting, graceMins } from "@/lib/db-core";
import { leaveTypesWithUse, listDepartments, listHolidays, listPositions, recentAudit, schedulesWithUse, type NamedRow } from "@/lib/settings";
import {
  addHolidayAction,
  deleteHolidayAction,
  deleteLeaveTypeAction,
  deleteNamedAction,
  deleteScheduleAction,
  saveGeneralAction,
  saveLeaveTypeAction,
  saveNamedAction,
  saveScheduleAction,
} from "./actions";

export const metadata = { title: "Settings" };

const DAYS = [1, 2, 3, 4, 5, 6, 0];
const check = "size-4 accent-[var(--primary)]";

function NamedList({ kind, title, rows }: { kind: "department" | "position"; title: string; rows: NamedRow[] }) {
  return (
    <Card id={`${kind}s`}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      {rows.length === 0 ? (
        <EmptyState title={`No ${kind}s yet.`}>Add the first one below. Employees need one.</EmptyState>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-start gap-2 px-4 py-2">
              <ActionForm action={saveNamedAction.bind(null, kind, row.id)} className="flex min-w-0 flex-1 flex-wrap items-center gap-2" messageClassName="basis-full">
                <Input name="name" defaultValue={row.name} aria-label={`Name of ${kind} ${row.name}`} required maxLength={80} className="h-9 min-w-40 flex-1" />
                <SubmitButton size="sm" variant="outline">
                  Rename
                </SubmitButton>
              </ActionForm>
              <ActionForm action={deleteNamedAction.bind(null, kind, row.id)} confirm={`Delete the ${kind} "${row.name}"? This cannot be undone.`} className="flex flex-col items-end">
                <SubmitButton size="sm" variant="ghost" pendingText="Deleting…" aria-label={`Delete ${kind} ${row.name}`}>
                  Delete
                </SubmitButton>
              </ActionForm>
              <p className="basis-full text-xs text-muted-foreground">{row.in_use === 0 ? "Not in use" : `Used by ${row.in_use} employee${row.in_use === 1 ? "" : "s"}`}</p>
            </li>
          ))}
        </ul>
      )}
      <CardContent className="border-t border-border">
        <ActionForm action={saveNamedAction.bind(null, kind, null)} resetOnSuccess className="flex flex-wrap items-end gap-2" messageClassName="basis-full">
          <Field label={`New ${kind}`} htmlFor={`new-${kind}`} className="min-w-40 flex-1">
            <Input id={`new-${kind}`} name="name" required maxLength={80} />
          </Field>
          <SubmitButton>Add</SubmitButton>
        </ActionForm>
      </CardContent>
    </Card>
  );
}

function ScheduleFields({ prefix, schedule }: { prefix: string; schedule?: { name: string; time_in: string; time_out: string; work_days: number[]; is_default: number } }) {
  const days = schedule?.work_days ?? [1, 2, 3, 4, 5];
  return (
    <>
      <Field label="Name" htmlFor={`${prefix}-name`}>
        <Input id={`${prefix}-name`} name="name" defaultValue={schedule?.name} required maxLength={60} />
      </Field>
      <Field label="Start" htmlFor={`${prefix}-in`}>
        <Input id={`${prefix}-in`} name="time_in" type="time" defaultValue={schedule?.time_in ?? "09:00"} required className="tabular" />
      </Field>
      <Field label="End" htmlFor={`${prefix}-out`}>
        <Input id={`${prefix}-out`} name="time_out" type="time" defaultValue={schedule?.time_out ?? "18:00"} required className="tabular" />
      </Field>
      <fieldset className="sm:col-span-2">
        <legend className="mb-1 text-sm font-medium">Work days</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {DAYS.map((d) => (
            <label key={d} className="inline-flex min-h-9 items-center gap-1.5 text-sm">
              <input type="checkbox" name="work_days" value={d} defaultChecked={days.includes(d)} className={check} />
              {weekdayShort(d)}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="inline-flex min-h-9 items-center gap-1.5 self-end text-sm">
        <input type="checkbox" name="is_default" defaultChecked={Boolean(schedule?.is_default)} className={check} />
        Default for new employees
      </label>
    </>
  );
}

export default async function SettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const db = await getDb();
  const today = manilaToday();
  const year = Number(sp.year) || Number(today.slice(0, 4));
  const companyName = await getSetting(db, "company_name");
  const grace = await graceMins(db);
  const departments = await listDepartments(db);
  const positions = await listPositions(db);
  const schedules = await schedulesWithUse(db);
  const leaveTypes = await leaveTypesWithUse(db);
  const holidays = await listHolidays(db, year);
  const log = await recentAudit(db);

  return (
    <>
      <PageHeader title="Settings" />
      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>Company and lateness</CardTitle>
          </CardHeader>
          <CardContent>
            <ActionForm action={saveGeneralAction} className="grid gap-4 sm:grid-cols-[1fr_14rem_auto] sm:items-start">
              <Field label="Company name" htmlFor="company_name">
                <Input id="company_name" name="company_name" defaultValue={companyName} required maxLength={100} />
              </Field>
              <Field label="Lateness grace period (minutes)" htmlFor="late_grace_mins" hint="Arriving this many minutes late or less counts as on time.">
                <Input id="late_grace_mins" name="late_grace_mins" type="number" min={0} max={120} step={1} defaultValue={grace} required className="tabular" />
              </Field>
              <div className="sm:pt-6">
                <SubmitButton>Save</SubmitButton>
              </div>
            </ActionForm>
          </CardContent>
        </Card>

        <div className="grid gap-4 lg:grid-cols-2">
          <NamedList kind="department" title="Departments" rows={departments} />
          <NamedList kind="position" title="Positions" rows={positions} />
        </div>

        <Card id="schedules">
          <CardHeader>
            <CardTitle>Work schedules</CardTitle>
            <span className="text-sm text-muted-foreground">Schedules cannot cross midnight.</span>
          </CardHeader>
          {schedules.length === 0 ? (
            <EmptyState title="No work schedules yet.">Add one below. It decides who is late, and which days count as absent.</EmptyState>
          ) : (
            <ul className="divide-y divide-border">
              {schedules.map((s) => (
                <li key={s.id} className="space-y-2 px-4 py-4">
                  <ActionForm key={JSON.stringify(s)} action={saveScheduleAction.bind(null, s.id)} className="grid gap-3 sm:grid-cols-3 lg:grid-cols-[1fr_8rem_8rem_2fr_auto_auto] lg:items-end">
                    <ScheduleFields prefix={`schedule-${s.id}`} schedule={s} />
                    <SubmitButton size="sm" variant="outline" className="self-end">
                      Save
                    </SubmitButton>
                  </ActionForm>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-muted-foreground">
                      {s.is_default ? "Default schedule · " : ""}
                      {s.in_use === 0 ? "Not in use" : `Used by ${s.in_use} employee${s.in_use === 1 ? "" : "s"}`}
                    </p>
                    <ActionForm action={deleteScheduleAction.bind(null, s.id)} confirm={`Delete the schedule "${s.name}"? This cannot be undone.`} className="flex flex-col items-end">
                      <SubmitButton size="sm" variant="ghost" pendingText="Deleting…" aria-label={`Delete schedule ${s.name}`}>
                        Delete
                      </SubmitButton>
                    </ActionForm>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <CardContent className="border-t border-border">
            <p className="mb-3 text-sm font-semibold">Add a schedule</p>
            <ActionForm action={saveScheduleAction.bind(null, null)} resetOnSuccess className="grid gap-3 sm:grid-cols-3 lg:grid-cols-[1fr_8rem_8rem_2fr_auto_auto] lg:items-end">
              <ScheduleFields prefix="schedule-new" />
              <SubmitButton size="sm" className="self-end">
                Add schedule
              </SubmitButton>
            </ActionForm>
          </CardContent>
        </Card>

        <Card id="leave-types">
          <CardHeader>
            <CardTitle>Leave types</CardTitle>
            <span className="text-sm text-muted-foreground">Leave annual credits empty for no limit.</span>
          </CardHeader>
          {leaveTypes.length === 0 ? (
            <EmptyState title="No leave types yet.">Add one below, such as Vacation Leave with 15 days a year.</EmptyState>
          ) : (
            <ul className="divide-y divide-border">
              {leaveTypes.map((t) => (
                <li key={t.id} className="space-y-2 px-4 py-4">
                  <ActionForm key={JSON.stringify(t)} action={saveLeaveTypeAction.bind(null, t.id)} className="grid gap-3 sm:grid-cols-[1fr_10rem_auto_auto_auto] sm:items-end">
                    <Field label="Name" htmlFor={`lt-${t.id}-name`}>
                      <Input id={`lt-${t.id}-name`} name="name" defaultValue={t.name} required maxLength={60} />
                    </Field>
                    <Field label="Annual credits (days)" htmlFor={`lt-${t.id}-credits`}>
                      <Input id={`lt-${t.id}-credits`} name="annual_credits" inputMode="numeric" defaultValue={t.annual_credits ?? ""} placeholder="No limit" className="tabular" />
                    </Field>
                    <label className="inline-flex min-h-10 items-center gap-1.5 text-sm">
                      <input type="checkbox" name="paid" defaultChecked={Boolean(t.paid)} className={check} />
                      Paid
                    </label>
                    <label className="inline-flex min-h-10 items-center gap-1.5 text-sm">
                      <input type="checkbox" name="active" defaultChecked={Boolean(t.active)} className={check} />
                      Active
                    </label>
                    <SubmitButton size="sm" variant="outline">
                      Save
                    </SubmitButton>
                  </ActionForm>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-muted-foreground">{t.in_use === 0 ? "Not in use" : `Used by ${t.in_use} leave request${t.in_use === 1 ? "" : "s"}`}</p>
                    <ActionForm action={deleteLeaveTypeAction.bind(null, t.id)} confirm={`Delete the leave type "${t.name}"? This cannot be undone.`} className="flex flex-col items-end">
                      <SubmitButton size="sm" variant="ghost" pendingText="Deleting…" aria-label={`Delete leave type ${t.name}`}>
                        Delete
                      </SubmitButton>
                    </ActionForm>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <CardContent className="border-t border-border">
            <p className="mb-3 text-sm font-semibold">Add a leave type</p>
            <ActionForm action={saveLeaveTypeAction.bind(null, null)} resetOnSuccess className="grid gap-3 sm:grid-cols-[1fr_10rem_auto_auto] sm:items-end">
              <Field label="Name" htmlFor="lt-new-name">
                <Input id="lt-new-name" name="name" required maxLength={60} />
              </Field>
              <Field label="Annual credits (days)" htmlFor="lt-new-credits">
                <Input id="lt-new-credits" name="annual_credits" inputMode="numeric" placeholder="No limit" className="tabular" />
              </Field>
              <label className="inline-flex min-h-10 items-center gap-1.5 text-sm">
                <input type="checkbox" name="paid" defaultChecked className={check} />
                Paid
              </label>
              <SubmitButton size="sm">Add leave type</SubmitButton>
            </ActionForm>
          </CardContent>
        </Card>

        <Card id="holidays">
          <CardHeader>
            <CardTitle>Holidays in {year}</CardTitle>
            <div className="flex gap-2">
              <Link href={`/settings?year=${year - 1}#holidays`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                ← {year - 1}
              </Link>
              <Link href={`/settings?year=${year + 1}#holidays`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                {year + 1} →
              </Link>
            </div>
          </CardHeader>
          <p className="border-b border-border bg-muted px-4 py-2 text-sm text-muted-foreground">
            A holiday is never counted as an absence. Add the movable ones (Holy Week, Eid, newly proclaimed days) each year.
          </p>
          {holidays.length === 0 ? (
            <EmptyState title={`No holidays listed for ${year}.`}>Add them below so they are not counted as absences.</EmptyState>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th sticky>Date</Th>
                  <Th>Name</Th>
                  <Th>
                    <span className="sr-only">Actions</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {holidays.map((h) => (
                  <tr key={h.id}>
                    <Td sticky className="tabular whitespace-nowrap">
                      {formatDate(h.date)}
                    </Td>
                    <Td>{h.name}</Td>
                    <Td>
                      <ActionForm action={deleteHolidayAction.bind(null, h.id)} confirm={`Delete the holiday "${h.name}" on ${h.date}? Days without attendance on that date will count as absent.`}>
                        <SubmitButton size="xs" variant="outline" pendingText="Deleting…" aria-label={`Delete holiday ${h.name}`}>
                          Delete
                        </SubmitButton>
                      </ActionForm>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          <CardContent className="border-t border-border">
            <ActionForm action={addHolidayAction} resetOnSuccess className="grid gap-3 sm:grid-cols-[12rem_1fr_auto] sm:items-end">
              <Field label="Date" htmlFor="holiday-date">
                <Input id="holiday-date" name="date" type="date" defaultValue={`${year}-${today.slice(5)}`} required />
              </Field>
              <Field label="Name" htmlFor="holiday-name">
                <Input id="holiday-name" name="name" required maxLength={80} placeholder="Maundy Thursday" />
              </Field>
              <SubmitButton>Add holiday</SubmitButton>
            </ActionForm>
          </CardContent>
        </Card>

        <Card id="activity">
          <CardHeader>
            <CardTitle>Recent activity</CardTitle>
            <span className="text-sm text-muted-foreground">What changed and when. One shared password, so not who.</span>
          </CardHeader>
          {log.length === 0 ? (
            <EmptyState title="Nothing has been changed yet." />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th sticky>When</Th>
                  <Th>Action</Th>
                  <Th>What</Th>
                </tr>
              </thead>
              <tbody>
                {log.map((entry) => (
                  <tr key={entry.id}>
                    <Td sticky className="tabular whitespace-nowrap font-normal">
                      {formatTimestamp(entry.at)}
                    </Td>
                    <Td className="capitalize">{entry.action}</Td>
                    <Td>{entry.summary}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>
    </>
  );
}
