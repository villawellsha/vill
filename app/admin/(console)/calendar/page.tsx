import { requireAccess } from "@/lib/auth";
import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { linkButton, PageTitle, primaryLink } from "@/components/admin-ui";
import { StatusBadge } from "@/components/status";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/table";
import { calendarRange, touchesDate } from "@/lib/admin";
import { listHalls } from "@/lib/catalog";
import { addMinutes, addMonths, formatDate, formatDateTime, formatMonth, formatTime, isDate, isMonth, manilaToday, monthDates, weekday } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { asOfLabel } from "@/lib/suite/cache";
import { suite } from "@/lib/suite-app";
import { readOnLeave, type OnLeave } from "@/lib/suite-reads";
import type { Block, Booking, Hall } from "@/lib/types";
import { cn } from "@/lib/utils";
import { createBlockAction, deleteBlockAction } from "../actions";

export const metadata = { title: "Calendar" };

// One colour and one letter per hall, so a booking's hall is never shown by colour alone.
const HALL_STYLES = ["border-[#9a3f1d]/40 bg-[#f7e3d8] text-[#6f2a10]", "border-[#1f6b4a]/40 bg-[#e0f0e6] text-[#14503a]", "border-[#3a4f8a]/40 bg-[#e3e8f6] text-[#2a3a6b]"];
const ROOM_STYLE = "border-[#6b5a2a]/40 bg-[#f3ecd2] text-[#54461c]";
const BLOCK_STYLE = "border-dashed border-foreground/50 bg-[repeating-linear-gradient(135deg,transparent_0_5px,rgb(39_33_27/0.08)_5px_10px)] text-foreground";

type Search = { month?: string; day?: string };

export default async function CalendarPage({ searchParams }: { searchParams: Promise<Search> }) {
  await requireAccess("manage");
  const params = await searchParams;
  const db = await getDb();
  const today = manilaToday();
  const day = params.day && isDate(params.day) ? params.day : null;
  const month = params.month && isMonth(params.month) ? params.month : (day ?? today).slice(0, 7);
  const dates = monthDates(month);
  const halls = await listHalls(db);
  const settings = await getSettings(db);
  const { bookings, blocks } = await calendarRange(db, dates[0], dates[dates.length - 1]);
  // SPEC-07 section 6.5: staffing next to the day's events. Asked only for the chosen day; never fails the page.
  const onLeave: OnLeave = day ? await readOnLeave(suite, day) : { state: "off" };

  const hallIndex = (id: number | null) => (id === null ? -1 : halls.findIndex((h) => h.id === id));
  const style = (id: number | null) => (id === null ? ROOM_STYLE : HALL_STYLES[hallIndex(id) % HALL_STYLES.length] ?? ROOM_STYLE);
  const letter = (id: number | null) => (id === null ? "R" : String.fromCharCode(65 + Math.max(0, hallIndex(id))));
  const hallName = (id: number | null) => halls.find((h) => h.id === id)?.name ?? "Rooms only";

  return (
    <>
      <PageTitle title="Calendar">
        <Link href={`/admin/calendar?month=${addMonths(month, -1)}`} className={linkButton} aria-label={`Previous month, ${formatMonth(addMonths(month, -1))}`}>← Previous</Link>
        <Link href={`/admin/calendar?month=${today.slice(0, 7)}&day=${today}`} className={linkButton}>Today</Link>
        <Link href={`/admin/calendar?month=${addMonths(month, 1)}`} className={linkButton} aria-label={`Next month, ${formatMonth(addMonths(month, 1))}`}>Next →</Link>
      </PageTitle>

      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className="text-lg font-semibold">{formatMonth(month)}</h2>
        <ul className="flex flex-wrap gap-2 text-xs">
          {halls.map((h) => (<li key={h.id} className={cn("rounded border px-2 py-0.5 font-medium", style(h.id))}>{letter(h.id)} · {h.name}</li>))}
          <li className={cn("rounded border px-2 py-0.5 font-medium", ROOM_STYLE)}>R · Rooms only</li>
          <li className={cn("rounded border px-2 py-0.5 font-medium", BLOCK_STYLE)}>Blocked</li>
        </ul>
      </div>

      <Card className="overflow-hidden">
        <div className="grid grid-cols-7 border-b border-border bg-muted text-center text-xs font-semibold uppercase text-muted-foreground" aria-hidden="true">
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (<span key={d} className="py-1.5">{d}</span>))}
        </div>
        <ul className="grid grid-cols-7">
          {Array.from({ length: weekday(dates[0]) }, (_, i) => (<li key={`b${i}`} className="min-h-16 border-b border-r border-border bg-muted/40 md:min-h-24" aria-hidden="true" />))}
          {dates.map((date) => {
            const dayBookings = bookings.filter((b) => touchesDate(b, date));
            const dayBlocks = blocks.filter((k) => touchesDate(k, date));
            return (
              <li key={date} className="min-h-16 min-w-0 border-b border-r border-border md:min-h-24">
                <Link
                  href={`/admin/calendar?month=${month}&day=${date}#day`}
                  className={cn("flex h-full min-w-0 flex-col gap-0.5 overflow-hidden p-1 hover:bg-muted/60", date === day && "bg-secondary ring-2 ring-inset ring-primary")}
                  aria-current={date === day ? "date" : undefined}
                >
                  <span className={cn("tabular text-xs font-semibold", date === today && "inline-flex h-5 w-5 items-center justify-center self-start rounded-full bg-primary text-primary-foreground")}>{Number(date.slice(8))}</span>
                  <span className="sr-only">{formatDate(date)}: {dayBookings.length} booking{dayBookings.length === 1 ? "" : "s"}{dayBlocks.length ? `, ${dayBlocks.length} block${dayBlocks.length === 1 ? "" : "s"}` : ""}</span>
                  <span className="flex min-w-0 flex-wrap gap-0.5 md:flex-col md:flex-nowrap" aria-hidden="true">
                    {dayBlocks.map((k) => (
                      <span key={`k${k.id}`} className={cn("truncate rounded border px-1 text-[0.65rem] font-medium leading-4", BLOCK_STYLE)}>
                        <span className="md:hidden">✕</span><span className="hidden md:inline">Blocked: {k.reason}</span>
                      </span>
                    ))}
                    {dayBookings.map((b) => (
                      <span key={b.id} className={cn("truncate rounded border px-1 text-[0.65rem] font-medium leading-4", style(b.hall_id), b.status === "pending" && "border-dashed")}>
                        {letter(b.hall_id)}<span className="hidden md:inline"> · {formatTime(b.start_at)} {b.package_snapshot}</span>
                      </span>
                    ))}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </Card>
      <p className="mt-2 text-xs text-muted-foreground">Choose a day to see its halls and rooms, add a staff booking, or block a space. A dashed outline means the booking is still pending.</p>

      <section id="day" className="mt-8 scroll-mt-4">
        {!day ? (
          <Card className="border-dashed"><EmptyState title="Choose a day">Tap a day in the calendar to see each hall and the rooms in use by time.</EmptyState></Card>
        ) : (
          <DayView
            day={day} isToday={day === today} onLeave={onLeave} halls={halls} prep={settings.prepMinutes} roomsTotal={settings.guestRoomsTotal}
            bookings={bookings.filter((b) => touchesDate(b, day) || touchesDate({ start_at: b.start_at, end_at: addMinutes(b.end_at, settings.prepMinutes) }, day))}
            blocks={blocks.filter((k) => touchesDate(k, day))}
            style={style} hallName={hallName}
          />
        )}
      </section>
    </>
  );
}

function DayView({
  day, isToday, onLeave, halls, bookings, blocks, prep, roomsTotal, style, hallName,
}: {
  day: string; isToday: boolean; onLeave: OnLeave; halls: Hall[]; bookings: Booking[]; blocks: Block[]; prep: number; roomsTotal: number;
  style: (id: number | null) => string; hallName: (id: number | null) => string;
}) {
  const busyEnd = (b: Booking) => addMinutes(b.end_at, prep);
  const clip = (dt: string) => (dt.slice(0, 10) === day ? formatTime(dt) : formatDateTime(dt));

  // Rooms in use by time: the count only changes when a booking starts or its preparation time ends.
  const withRooms = bookings.filter((b) => b.rooms_needed > 0 && (b.status === "pending" || b.status === "confirmed"));
  const dayStart = `${day} 00:00`;
  const dayEnd = addMinutes(dayStart, 24 * 60);
  const cuts = [...new Set([dayStart, dayEnd, ...withRooms.flatMap((b) => [b.start_at, busyEnd(b)]).filter((t) => t > dayStart && t < dayEnd)])].sort();
  const segments = cuts.slice(0, -1).map((from, i) => {
    const active = withRooms.filter((b) => b.start_at <= from && from < busyEnd(b));
    return { from, to: cuts[i + 1], used: active.reduce((n, b) => n + b.rooms_needed, 0), codes: active.map((b) => `${b.code} (${b.rooms_needed})`) };
  });

  const groups: { id: number | null; name: string }[] = [...halls.map((h) => ({ id: h.id as number | null, name: h.name })), { id: null, name: "Rooms only (no hall)" }];

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">{formatDate(day)}</h2>
        <Link href={`/admin/bookings/new?date=${day}`} className={primaryLink}>New staff booking on this day</Link>
      </div>
      {onLeave.state === "ok" && (
        <p className="mb-4 rounded-lg border border-border bg-card px-4 py-2.5 text-sm" data-testid="on-leave">
          <span className="font-semibold">{isToday ? "On leave today" : "On leave this day"}: {onLeave.names.length}</span>
          {onLeave.names.length > 0 && <span> · {onLeave.names.join(", ")}</span>}
          <span className="ml-2 text-xs text-muted-foreground">From HR</span>
          {onLeave.stale && <span role="status" className="ml-2 rounded border border-warn/30 bg-warn-soft px-1.5 py-0.5 text-xs text-warn">HR did not answer. As of {asOfLabel(onLeave.asOf)}.</span>}
        </p>
      )}
      {onLeave.state === "down" && (
        <p role="status" className="mb-4 rounded-lg border border-warn/30 bg-warn-soft px-4 py-2.5 text-sm text-warn" data-testid="on-leave">
          The HR system did not answer, so who is on leave cannot be shown right now.
        </p>
      )}
      <div className="grid gap-5 lg:grid-cols-2 [&>*]:min-w-0">
        <Card>
          <CardHeader><CardTitle>Halls</CardTitle></CardHeader>
          <CardContent className="space-y-5">
            {groups.map((g) => {
              const list = bookings.filter((b) => b.hall_id === g.id);
              const blocked = blocks.filter((k) => k.hall_id === null || k.hall_id === g.id);
              if (g.id === null && list.length === 0) return null;
              return (
                <div key={g.id ?? "none"}>
                  <h3 className="mb-1.5 font-semibold">{g.name}</h3>
                  {list.length === 0 && blocked.length === 0 && <p className="text-muted-foreground">Free all day.</p>}
                  <ul className="space-y-1.5">
                    {blocked.map((k) => (
                      <li key={`k${k.id}`} className={cn("rounded-md border px-3 py-2", BLOCK_STYLE)}>
                        <span className="font-semibold">Blocked</span> {clip(k.start_at)}–{clip(k.end_at)} · {k.reason}{k.hall_id === null ? " (whole villa)" : ""}
                      </li>
                    ))}
                    {list.map((b) => (
                      <li key={b.id} className={cn("flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2", style(b.hall_id))}>
                        <span>
                          <Link href={`/admin/bookings/${b.id}`} className="font-semibold underline underline-offset-4">{b.code}</Link> {b.package_snapshot}
                          <span className="tabular block text-xs">{clip(b.start_at)}–{clip(b.end_at)}, then preparing until {clip(busyEnd(b))} · {b.customer_name} · {b.guests} guests{b.rooms_needed ? ` · ${b.rooms_needed} room${b.rooms_needed === 1 ? "" : "s"}` : ""}</span>
                        </span>
                        <StatusBadge status={b.status} />
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
            {halls.length === 0 && <p className="text-muted-foreground">No halls are set up yet. Run the seed to add the villa&apos;s halls.</p>}
          </CardContent>
        </Card>

        <div className="space-y-5">
          <Card>
            <CardHeader><CardTitle>Guest rooms in use ({roomsTotal} in total)</CardTitle></CardHeader>
            <CardContent>
              <ul className="space-y-1.5">
                {segments.map((s) => (
                  <li key={s.from} className="flex flex-wrap items-baseline justify-between gap-x-4">
                    <span className="tabular">{formatTime(s.from)}–{s.to === dayEnd ? "12:00 MN" : formatTime(s.to)}</span>
                    <span className={cn("font-semibold", s.used >= roomsTotal && "text-bad")}>{s.used} of {roomsTotal} in use{s.used >= roomsTotal ? " (full)" : ""}</span>
                    {s.codes.length > 0 && <span className="w-full text-xs text-muted-foreground">{s.codes.join(", ")}</span>}
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs text-muted-foreground">Includes {prep} minutes of preparation after each booking.</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Blocks on this day</CardTitle></CardHeader>
            <CardContent>
              {blocks.length === 0 ? (
                <p className="text-muted-foreground">No blocks.</p>
              ) : (
                <ul className="space-y-2">
                  {blocks.map((k) => (
                    <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2">
                      <span>
                        <span className="font-semibold">{k.hall_id === null ? "Whole villa" : hallName(k.hall_id)}</span> · {k.reason}
                        <span className="tabular block text-xs text-muted-foreground">{formatDateTime(k.start_at)} to {formatDateTime(k.end_at)}</span>
                      </span>
                      <ActionForm action={deleteBlockAction} confirm="Remove this block? Guests will be able to book that time again.">
                        <input type="hidden" name="blockId" value={k.id} />
                        <SubmitButton size="xs" variant="outline" pendingText="…">Remove</SubmitButton>
                      </ActionForm>
                    </li>
                  ))}
                </ul>
              )}
              <h3 className="mb-2 mt-5 font-semibold">Block a space</h3>
              <ActionForm action={createBlockAction} resetOnSuccess className="grid gap-3 sm:grid-cols-2">
                <Field label="Space" htmlFor="space" className="sm:col-span-2">
                  <Select id="space" name="space" defaultValue="villa">
                    <option value="villa">Whole villa</option>
                    {halls.map((h) => (<option key={h.id} value={h.id}>{h.name}</option>))}
                  </Select>
                </Field>
                <Field label="From date" htmlFor="startDate"><Input id="startDate" name="startDate" type="date" defaultValue={day} required /></Field>
                <Field label="From time" htmlFor="startTime"><Input id="startTime" name="startTime" type="time" defaultValue="00:00" required /></Field>
                <Field label="To date" htmlFor="endDate"><Input id="endDate" name="endDate" type="date" defaultValue={day} required /></Field>
                <Field label="To time" htmlFor="endTime"><Input id="endTime" name="endTime" type="time" defaultValue="23:59" required /></Field>
                <Field label="Reason" htmlFor="reason" className="sm:col-span-2"><Input id="reason" name="reason" required maxLength={200} placeholder="Maintenance, private use…" /></Field>
                <div className="sm:col-span-2"><SubmitButton>Add block</SubmitButton></div>
              </ActionForm>
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
