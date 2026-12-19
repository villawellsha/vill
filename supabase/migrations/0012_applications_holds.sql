-- Triple R Rentals · build step 8 · applications and staff holds:
-- applications, the rest of reservations (no fee yet), booking_events.
-- SPEC §5.3 rule 13, §5.6 rules 48 and 50; rules 3, 7 and 8 already hold
-- through the triggers of 0009.
--
-- No business data is created here.
--
-- How it works:
--   * A signed-in person applies for a place that is on show (rule 4) with
--     rentals.submit_application(). Nobody has insert or update privilege on
--     applications or reservations: the functions below are the only way to
--     write them, and each checks who is calling.
--   * Office staff review, approve or decline (with a reason). Approving
--     creates the tenant record and the draft lease from build step 9 on,
--     when this file's approve_application() is replaced.
--   * Office staff may hold the place for an applicant: a reservation with no
--     fee, `active` at once, which sets the place `reserved` (rule 3, by the
--     trigger of 0009) until `hold_until`. Online booking with a holding fee,
--     the booking code and cancellation policies arrive with build step 13.
--   * A hold that ends (cancelled, declined, expired) returns the place to
--     `available` in the same transaction (rule 8, trigger of 0009).
--   * Every step of a reservation is one booking_events row, written by trigger.

-- A number from settings, for rule functions. Not callable by signed-in people.
create or replace function rentals.setting_number(p_key text, p_default numeric)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select case when jsonb_typeof(s.value) = 'number' then (s.value #>> '{}')::numeric end
     from rentals.settings s where s.key = p_key),
    p_default
  )
$$;

revoke all on function rentals.setting_number(text, numeric) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- applications
-- ---------------------------------------------------------------------------

create table if not exists rentals.applications (
  id uuid primary key default gen_random_uuid(),
  applicant_id uuid not null references rentals.profiles (id) on delete restrict,
  unit_id uuid references rentals.units (id) on delete restrict,
  bed_id uuid references rentals.beds (id) on delete restrict,
  desired_move_in date not null,
  stay_months integer constraint applications_stay_months_check check (stay_months between 1 and 120),
  occupants integer not null default 1 constraint applications_occupants_check check (occupants between 1 and 50),
  employer_or_business text not null default ''
    constraint applications_employer_length check (char_length(employer_or_business) <= 300),
  -- Object name in the private bucket, under the applicant's own folder.
  id_file_path text
    constraint applications_id_file_path_check
    check (id_file_path ~ '^[0-9a-f-]{36}/ids/[0-9a-f-]{36}\.(jpg|png|webp|pdf)$'),
  status text not null default 'submitted'
    constraint applications_status_check check (status in ('submitted', 'under_review', 'approved', 'declined', 'withdrawn')),
  decision_note text not null default '' constraint applications_decision_note_length check (char_length(decision_note) <= 1000),
  decided_by uuid,
  decided_at timestamptz,
  inquiry_id uuid references rentals.inquiries (id) on delete set null,
  consent_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid,
  constraint applications_one_target check (num_nonnulls(unit_id, bed_id) = 1),
  constraint applications_id_file_owner check (id_file_path is null or left(id_file_path, 36) = applicant_id::text),
  -- Rule 48: declining needs a reason.
  constraint applications_decline_needs_reason check (status <> 'declined' or char_length(btrim(decision_note)) >= 3)
);

-- Rule 13: a person has at most one open application per unit or bed.
create unique index if not exists applications_one_open_per_unit on rentals.applications (applicant_id, unit_id)
  where status in ('submitted', 'under_review');
create unique index if not exists applications_one_open_per_bed on rentals.applications (applicant_id, bed_id)
  where status in ('submitted', 'under_review');
create index if not exists applications_status_idx on rentals.applications (status, created_at desc);
create index if not exists applications_applicant_idx on rentals.applications (applicant_id);
create index if not exists applications_unit_idx on rentals.applications (unit_id);
create index if not exists applications_bed_idx on rentals.applications (bed_id);

drop trigger if exists applications_stamp on rentals.applications;
create trigger applications_stamp
  before insert on rentals.applications
  for each row execute function rentals.stamp_insert();

drop trigger if exists applications_touch on rentals.applications;
create trigger applications_touch
  before update on rentals.applications
  for each row execute function rentals.touch_actor();

-- An application stays with the person and the place it was made for, and a
-- room rented by the bed is applied for bed by bed (rule 1).
create or replace function rentals.applications_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and (
    new.applicant_id <> old.applicant_id or new.unit_id is distinct from old.unit_id or new.bed_id is distinct from old.bed_id
  ) then
    raise exception 'An application cannot be moved to another person or place.' using errcode = 'P0001';
  end if;
  if tg_op = 'INSERT' and new.unit_id is not null
     and exists (select 1 from rentals.units u where u.id = new.unit_id and u.rent_mode = 'by_bed') then
    raise exception 'This unit is rented by the bed: apply for one of its beds.' using errcode = 'P0001';
  end if;
  return new;
end
$$;

revoke all on function rentals.applications_guard() from public, anon, authenticated;

drop trigger if exists applications_guard on rentals.applications;
create trigger applications_guard
  before insert or update on rentals.applications
  for each row execute function rentals.applications_guard();

-- ---------------------------------------------------------------------------
-- reservations: the rest of the table started in 0009.
--
-- The new columns are nullable or defaulted so that the status rules of 0009
-- keep working unchanged; rentals.place_hold() is what fills them.
-- ---------------------------------------------------------------------------

alter table rentals.reservations add column if not exists applicant_id uuid;
alter table rentals.reservations add column if not exists application_id uuid;
alter table rentals.reservations add column if not exists source text not null default 'staff';
alter table rentals.reservations add column if not exists hold_until timestamptz;
alter table rentals.reservations add column if not exists fee_centavos bigint not null default 0;
alter table rentals.reservations add column if not exists note text not null default '';
alter table rentals.reservations add column if not exists closed_reason text not null default '';
alter table rentals.reservations add column if not exists closed_at timestamptz;
alter table rentals.reservations add column if not exists closed_by uuid;
alter table rentals.reservations add column if not exists created_by uuid;

alter table rentals.reservations drop constraint if exists reservations_applicant_fk;
alter table rentals.reservations add constraint reservations_applicant_fk
  foreign key (applicant_id) references rentals.profiles (id) on delete restrict;

alter table rentals.reservations drop constraint if exists reservations_application_fk;
alter table rentals.reservations add constraint reservations_application_fk
  foreign key (application_id) references rentals.applications (id) on delete restrict;

alter table rentals.reservations drop constraint if exists reservations_source_check;
alter table rentals.reservations add constraint reservations_source_check check (source in ('staff', 'online'));

alter table rentals.reservations drop constraint if exists reservations_fee_check;
alter table rentals.reservations add constraint reservations_fee_check check (fee_centavos >= 0);

alter table rentals.reservations drop constraint if exists reservations_text_lengths;
alter table rentals.reservations add constraint reservations_text_lengths
  check (char_length(note) <= 1000 and char_length(closed_reason) <= 1000);

create index if not exists reservations_applicant_idx on rentals.reservations (applicant_id);
create index if not exists reservations_application_idx on rentals.reservations (application_id);
create index if not exists reservations_hold_until_idx on rentals.reservations (hold_until) where status = 'active';

-- ---------------------------------------------------------------------------
-- booking_events: what happened to a reservation, when, and who did it.
-- Append-only, written by trigger so that no path can skip it.
-- ---------------------------------------------------------------------------

create table if not exists rentals.booking_events (
  id uuid primary key default gen_random_uuid(),
  reservation_id uuid not null references rentals.reservations (id) on delete restrict,
  event text not null
    constraint booking_events_event_check
    check (event in ('created', 'activated', 'converted', 'expired', 'cancelled', 'declined', 'checked_in', 'note')),
  actor_id uuid,  -- the signed-in person; null for the system
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()  -- by convention; never changes
);

create index if not exists booking_events_reservation_idx on rentals.booking_events (reservation_id, created_at);

drop trigger if exists booking_events_append_only on rentals.booking_events;
create trigger booking_events_append_only
  before update or delete on rentals.booking_events
  for each row execute function rentals.refuse_change();

drop trigger if exists booking_events_no_truncate on rentals.booking_events;
create trigger booking_events_no_truncate
  before truncate on rentals.booking_events
  for each statement execute function rentals.refuse_change();

create or replace function rentals.reservations_log_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into rentals.booking_events (reservation_id, event, actor_id, note)
    values (new.id, 'created', (select auth.uid()),
            case new.source when 'staff' then 'Held by staff' else 'Checkout started' end);
    return new;
  end if;
  insert into rentals.booking_events (reservation_id, event, actor_id, note)
  values (
    new.id,
    case new.status when 'active' then 'activated' when 'pending_payment' then 'note' else new.status end,
    (select auth.uid()),
    case when new.status in ('expired', 'cancelled', 'declined') then new.closed_reason else '' end
  );
  return new;
end
$$;

revoke all on function rentals.reservations_log_event() from public, anon, authenticated;

drop trigger if exists reservations_log_event_insert on rentals.reservations;
create trigger reservations_log_event_insert
  after insert on rentals.reservations
  for each row execute function rentals.reservations_log_event();

drop trigger if exists reservations_log_event_update on rentals.reservations;
create trigger reservations_log_event_update
  after update of status on rentals.reservations
  for each row
  when (old.status is distinct from new.status)
  execute function rentals.reservations_log_event();

-- ---------------------------------------------------------------------------
-- The name of a place, for the person it concerns. A tenant has no access to
-- units and beds of their own (the public pages read as a visitor), and a
-- place that is reserved for them is no longer on show, so their own screens
-- ask here. Answers only to office staff and to someone with an application
-- or a reservation on that place.
-- ---------------------------------------------------------------------------

create or replace function rentals.place_title(p_unit_id uuid, p_bed_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when num_nonnulls(p_unit_id, p_bed_id) <> 1 then null
    when not (
      (select rentals.is_staff())
      or exists (
        select 1 from rentals.applications a
        where a.applicant_id = (select auth.uid())
          and a.unit_id is not distinct from p_unit_id and a.bed_id is not distinct from p_bed_id
      )
      or exists (
        select 1 from rentals.reservations r
        where r.applicant_id = (select auth.uid())
          and r.unit_id is not distinct from p_unit_id and r.bed_id is not distinct from p_bed_id
      )
    ) then null
    when p_unit_id is not null then (
      select u.name || ' · ' || p.name from rentals.units u join rentals.properties p on p.id = u.property_id where u.id = p_unit_id
    )
    else (
      select u.name || ' · ' || b.label || ' · ' || p.name
      from rentals.beds b
      join rentals.units u on u.id = b.unit_id
      join rentals.properties p on p.id = u.property_id
      where b.id = p_bed_id
    )
  end
$$;

revoke all on function rentals.place_title(uuid, uuid) from public, anon;
grant execute on function rentals.place_title(uuid, uuid) to authenticated, app_rentals;

-- ---------------------------------------------------------------------------
-- Applying (rule 13)
-- ---------------------------------------------------------------------------

create or replace function rentals.submit_application(
  p_listing_id uuid,
  p_move_in date,
  p_stay_months integer,
  p_occupants integer,
  p_employer text,
  p_id_path text,
  p_consent boolean
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_today date := rentals.manila_today();
  v_target record;
  v_status text;
  v_from date;
  v_id uuid;
  v_inquiry_id uuid;
begin
  if v_uid is null or not exists (select 1 from rentals.profiles p where p.id = v_uid) then
    raise exception 'Sign in to apply.' using errcode = '42501';
  end if;
  if p_consent is not true then
    raise exception 'Tick the box to agree to the privacy notice before applying.' using errcode = 'P0001';
  end if;
  select * into v_target from rentals.listing_target(p_listing_id);
  if not found then
    raise exception 'This place is no longer listed, so you cannot apply for it now.' using errcode = 'P0002';
  end if;

  if p_move_in is null or p_move_in < v_today then
    raise exception 'Choose a move-in date from today on.' using errcode = 'P0001';
  end if;
  if p_move_in > v_today + 365 then
    raise exception 'Choose a move-in date within the next year.' using errcode = 'P0001';
  end if;
  if v_target.unit_id is not null then
    select u.status, u.available_from into v_status, v_from from rentals.units u where u.id = v_target.unit_id;
  else
    select b.status, b.available_from into v_status, v_from from rentals.beds b where b.id = v_target.bed_id;
  end if;
  if v_status = 'notice' and p_move_in < v_from then
    raise exception 'This place is free from %. Choose a move-in date on or after it.', to_char(v_from, 'FMMonth FMDD, YYYY')
      using errcode = 'P0001';
  end if;
  if p_occupants is null or p_occupants not between 1 and 50 then
    raise exception 'Enter how many people will live there, from 1 to 50.' using errcode = 'P0001';
  end if;
  if p_stay_months is not null and p_stay_months not between 1 and 120 then
    raise exception 'Enter how many months you plan to stay, from 1 to 120, or leave it empty.' using errcode = 'P0001';
  end if;
  if char_length(coalesce(p_employer, '')) > 300 then
    raise exception 'Keep the employer or business to 300 characters or fewer.' using errcode = 'P0001';
  end if;
  if p_id_path is not null and (
    p_id_path !~ '^[0-9a-f-]{36}/ids/[0-9a-f-]{36}\.(jpg|png|webp|pdf)$' or left(p_id_path, 36) <> v_uid::text
  ) then
    raise exception 'The ID file could not be attached. Upload it again.' using errcode = 'P0001';
  end if;

  -- Rule 13
  if exists (
    select 1 from rentals.applications a
    where a.applicant_id = v_uid and a.status in ('submitted', 'under_review')
      and a.unit_id is not distinct from v_target.unit_id and a.bed_id is not distinct from v_target.bed_id
  ) then
    raise exception 'You already have an open application for this place. Find it under My applications.' using errcode = 'P0001';
  end if;

  insert into rentals.applications (
    applicant_id, unit_id, bed_id, desired_move_in, stay_months, occupants, employer_or_business, id_file_path, consent_at
  )
  values (
    v_uid, v_target.unit_id, v_target.bed_id, p_move_in, p_stay_months, p_occupants, btrim(coalesce(p_employer, '')), p_id_path, now()
  )
  returning id into v_id;

  -- The person's inquiry about the same place, if there is one, moves to `applied` (rule 51).
  select i.id into v_inquiry_id
  from rentals.inquiries i
  where i.status in ('new', 'contacted', 'viewing')
    and i.unit_id is not distinct from v_target.unit_id and i.bed_id is not distinct from v_target.bed_id
    and (
      i.profile_id = v_uid
      or (i.email <> '' and lower(i.email) = (select lower(p.email) from rentals.profiles p where p.id = v_uid))
    )
  order by i.created_at desc
  limit 1;
  if v_inquiry_id is not null then
    update rentals.inquiries i set status = 'applied', profile_id = coalesce(i.profile_id, v_uid) where i.id = v_inquiry_id;
    update rentals.applications a set inquiry_id = v_inquiry_id where a.id = v_id;
  end if;
  return v_id;
end
$$;

revoke all on function rentals.submit_application(uuid, date, integer, integer, text, text, boolean) from public, anon;
grant execute on function rentals.submit_application(uuid, date, integer, integer, text, text, boolean) to authenticated;

-- The applicant adds or replaces their ID file while the application is open.
create or replace function rentals.attach_application_id(p_application_id uuid, p_id_path text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  if p_id_path is null or p_id_path !~ '^[0-9a-f-]{36}/ids/[0-9a-f-]{36}\.(jpg|png|webp|pdf)$' or left(p_id_path, 36) <> v_uid::text then
    raise exception 'The ID file could not be attached. Upload it again.' using errcode = 'P0001';
  end if;
  update rentals.applications a set id_file_path = p_id_path
  where a.id = p_application_id and a.applicant_id = v_uid and a.status in ('submitted', 'under_review');
  if not found then
    raise exception 'That application is not open, so its ID cannot be changed.' using errcode = 'P0001';
  end if;
end
$$;

revoke all on function rentals.attach_application_id(uuid, text) from public, anon;
grant execute on function rentals.attach_application_id(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Ending a reservation. Internal: the callers below check who may.
-- The status change itself frees the place (rule 8, trigger of 0009).
-- ---------------------------------------------------------------------------

create or replace function rentals.reservation_close(p_reservation_id uuid, p_status text, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_status not in ('expired', 'cancelled', 'declined') then
    raise exception 'A reservation ends as expired, cancelled or declined.' using errcode = '22023';
  end if;
  update rentals.reservations r
  set status = p_status, closed_reason = left(btrim(coalesce(p_reason, '')), 1000), closed_at = now(), closed_by = (select auth.uid())
  where r.id = p_reservation_id and r.status in ('pending_payment', 'active');
end
$$;

revoke all on function rentals.reservation_close(uuid, text, text) from public, anon, authenticated;

-- The applicant withdraws an open application. Any hold made for it is released (rule 8).
create or replace function rentals.withdraw_application(p_application_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_row rentals.applications%rowtype;
  v_hold uuid;
begin
  select * into v_row from rentals.applications a where a.id = p_application_id for update;
  if not found or v_uid is null or v_row.applicant_id <> v_uid then
    raise exception 'That application could not be found.' using errcode = 'P0002';
  end if;
  if v_row.status not in ('submitted', 'under_review') then
    raise exception 'Only an open application can be withdrawn. For an approved one, contact us.' using errcode = 'P0001';
  end if;
  update rentals.applications a set status = 'withdrawn', decided_at = now() where a.id = p_application_id;
  for v_hold in
    select r.id from rentals.reservations r where r.application_id = p_application_id and r.status in ('pending_payment', 'active')
  loop
    perform rentals.reservation_close(v_hold, 'cancelled', 'Application withdrawn');
  end loop;
end
$$;

revoke all on function rentals.withdraw_application(uuid) from public, anon;
grant execute on function rentals.withdraw_application(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Review by office staff (rules 13 and 48)
-- ---------------------------------------------------------------------------

create or replace function rentals.start_application_review(p_application_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select rentals.is_staff()) then
    raise exception 'Only office staff can review an application.' using errcode = '42501';
  end if;
  update rentals.applications a set status = 'under_review' where a.id = p_application_id and a.status = 'submitted';
  if not found then
    raise exception 'Only a newly submitted application can be put under review.' using errcode = 'P0001';
  end if;
end
$$;

revoke all on function rentals.start_application_review(uuid) from public, anon;
grant execute on function rentals.start_application_review(uuid) to authenticated;

-- Build step 9 replaces this function so that approving also creates the
-- tenant record and one draft lease (the rest of rule 13).
create or replace function rentals.approve_application(p_application_id uuid, p_note text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_note text := btrim(coalesce(p_note, ''));
begin
  if (select auth.uid()) is null or not (select rentals.is_staff()) then
    raise exception 'Only office staff can approve an application.' using errcode = '42501';
  end if;
  if char_length(v_note) > 1000 then
    raise exception 'Keep the note to 1,000 characters or fewer.' using errcode = 'P0001';
  end if;
  update rentals.applications a
  set status = 'approved', decision_note = v_note, decided_by = (select auth.uid()), decided_at = now()
  where a.id = p_application_id and a.status in ('submitted', 'under_review');
  if not found then
    raise exception 'Only an open application can be approved.' using errcode = 'P0001';
  end if;
end
$$;

revoke all on function rentals.approve_application(uuid, text) from public, anon;
grant execute on function rentals.approve_application(uuid, text) to authenticated;

-- Rule 48: declined with a reason. Rule 13: any hold made for it is released
-- (rule 8). No fee is held before build step 13, so there is nothing to refund yet.
create or replace function rentals.decline_application(p_application_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_hold uuid;
begin
  if (select auth.uid()) is null or not (select rentals.is_staff()) then
    raise exception 'Only office staff can decline an application.' using errcode = '42501';
  end if;
  if char_length(v_reason) < 3 then
    raise exception 'Give a reason for declining. The applicant is told.' using errcode = 'P0001';
  end if;
  if char_length(v_reason) > 1000 then
    raise exception 'Keep the reason to 1,000 characters or fewer.' using errcode = 'P0001';
  end if;
  update rentals.applications a
  set status = 'declined', decision_note = v_reason, decided_by = (select auth.uid()), decided_at = now()
  where a.id = p_application_id and a.status in ('submitted', 'under_review');
  if not found then
    raise exception 'Only an open application can be declined.' using errcode = 'P0001';
  end if;
  for v_hold in
    select r.id from rentals.reservations r where r.application_id = p_application_id and r.status in ('pending_payment', 'active')
  loop
    perform rentals.reservation_close(v_hold, 'declined', v_reason);
  end loop;
end
$$;

revoke all on function rentals.decline_application(uuid, text) from public, anon;
grant execute on function rentals.decline_application(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Staff holds: a reservation with no fee.
-- ---------------------------------------------------------------------------

-- Holds the place of an application for its applicant. With no number of
-- days given, the hold lasts the `hold_days` of settings.
create or replace function rentals.place_hold(p_application_id uuid, p_days integer default null, p_note text default '')
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_app rentals.applications%rowtype;
  v_days integer := coalesce(p_days, rentals.setting_number('hold_days', 3)::integer);
  v_note text := btrim(coalesce(p_note, ''));
  v_status text;
  v_id uuid;
begin
  if (select auth.uid()) is null or not (select rentals.is_staff()) then
    raise exception 'Only office staff can hold a place.' using errcode = '42501';
  end if;
  if v_days not between 1 and 90 then
    raise exception 'A hold lasts from 1 to 90 days.' using errcode = 'P0001';
  end if;
  if char_length(v_note) > 1000 then
    raise exception 'Keep the note to 1,000 characters or fewer.' using errcode = 'P0001';
  end if;
  select * into v_app from rentals.applications a where a.id = p_application_id for update;
  if not found then
    raise exception 'That application could not be found.' using errcode = 'P0002';
  end if;
  if v_app.status not in ('submitted', 'under_review', 'approved') then
    raise exception 'A place is held only for an application that is open or approved.' using errcode = 'P0001';
  end if;

  -- Rule 7, in plain words before the unique index has to say it.
  v_status := rentals.status_locked(v_app.unit_id, v_app.bed_id);
  if exists (
    select 1 from rentals.reservations r
    where r.status in ('pending_payment', 'active')
      and r.unit_id is not distinct from v_app.unit_id and r.bed_id is not distinct from v_app.bed_id
  ) then
    raise exception 'This place is already held. Release that hold first.' using errcode = 'P0001';
  end if;
  if v_status <> 'available' then
    raise exception 'This place cannot be held now: it is not available.' using errcode = 'P0001';
  end if;

  insert into rentals.reservations (unit_id, bed_id, status, applicant_id, application_id, source, hold_until, fee_centavos, note, created_by)
  values (v_app.unit_id, v_app.bed_id, 'active', v_app.applicant_id, v_app.id, 'staff', now() + make_interval(days => v_days), 0, v_note, (select auth.uid()))
  returning id into v_id;
  return v_id;
end
$$;

revoke all on function rentals.place_hold(uuid, integer, text) from public, anon;
grant execute on function rentals.place_hold(uuid, integer, text) to authenticated;

-- Cancel or decline a live reservation.
--   office staff : either, always with a reason (rule 48)
--   the applicant: cancel their own
create or replace function rentals.end_reservation(p_reservation_id uuid, p_status text, p_reason text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_staff boolean := (select rentals.is_staff());
  v_reason text := btrim(coalesce(p_reason, ''));
  v_row rentals.reservations%rowtype;
begin
  if v_uid is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  select * into v_row from rentals.reservations r where r.id = p_reservation_id for update;
  if not found or not (v_staff or v_row.applicant_id = v_uid) then
    raise exception 'That reservation could not be found.' using errcode = 'P0002';
  end if;
  if p_status is null or p_status not in ('cancelled', 'declined') then
    raise exception 'A reservation can be cancelled or declined.' using errcode = '22023';
  end if;
  if p_status = 'declined' and not v_staff then
    raise exception 'Only office staff can decline a reservation.' using errcode = '42501';
  end if;
  if v_staff and v_row.applicant_id is distinct from v_uid and char_length(v_reason) < 3 then
    raise exception 'Give a reason. The person is told.' using errcode = 'P0001';
  end if;
  if char_length(v_reason) > 1000 then
    raise exception 'Keep the reason to 1,000 characters or fewer.' using errcode = 'P0001';
  end if;
  if v_row.status not in ('pending_payment', 'active') then
    raise exception 'This reservation has already ended.' using errcode = 'P0001';
  end if;
  perform rentals.reservation_close(p_reservation_id, p_status, v_reason);
end
$$;

revoke all on function rentals.end_reservation(uuid, text, text) from public, anon;
grant execute on function rentals.end_reservation(uuid, text, text) to authenticated;

-- Rule 50: an active reservation not converted to a lease by its `hold until`
-- time expires, and the place is free again (rule 8). For the scheduled
-- route only. Running it twice changes nothing the second time. Returns the
-- holds it ended, so that the people can be told.
create or replace function rentals.expire_holds(p_now timestamptz default now())
returns table (reservation_id uuid, applicant_id uuid, unit_id uuid, bed_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row record;
begin
  for v_row in
    select r.id, r.applicant_id, r.unit_id, r.bed_id
    from rentals.reservations r
    where r.status = 'active' and r.hold_until is not null and r.hold_until <= p_now
    order by r.hold_until
    for update
  loop
    perform rentals.reservation_close(v_row.id, 'expired', 'The hold ran out');
    reservation_id := v_row.id;
    applicant_id := v_row.applicant_id;
    unit_id := v_row.unit_id;
    bed_id := v_row.bed_id;
    return next;
  end loop;
end
$$;

revoke all on function rentals.expire_holds(timestamptz) from public, anon, authenticated;
grant execute on function rentals.expire_holds(timestamptz) to app_rentals;

-- ---------------------------------------------------------------------------
-- Row Level Security
--
-- applications
--   the applicant : read their own
--   staff, admin  : read all
--   caretaker     : nothing (an application carries an ID; SPEC §4)
--   everyone      : writes only through the functions above
-- reservations
--   the applicant : read their own
--   staff, admin  : read all
--   caretaker     : nothing yet (check-in arrives with build step 13)
-- booking_events
--   whoever can read the reservation reads its events; nobody writes
-- ---------------------------------------------------------------------------

alter table rentals.applications enable row level security;

revoke all on rentals.applications from public, anon, authenticated;
grant select on rentals.applications to authenticated;
grant select, insert, update on rentals.applications to app_rentals;

drop policy if exists applications_select_own on rentals.applications;
create policy applications_select_own on rentals.applications
  for select to authenticated
  using (applicant_id = (select auth.uid()));

drop policy if exists applications_select_office on rentals.applications;
create policy applications_select_office on rentals.applications
  for select to authenticated
  using ((select rentals.is_staff()));

grant select on rentals.reservations to authenticated;

drop policy if exists reservations_select_own on rentals.reservations;
create policy reservations_select_own on rentals.reservations
  for select to authenticated
  using (applicant_id = (select auth.uid()));

drop policy if exists reservations_select_office on rentals.reservations;
create policy reservations_select_office on rentals.reservations
  for select to authenticated
  using ((select rentals.is_staff()));

alter table rentals.booking_events enable row level security;

revoke all on rentals.booking_events from public, anon, authenticated;
grant select on rentals.booking_events to authenticated;
grant select, insert on rentals.booking_events to app_rentals;

drop policy if exists booking_events_select_office on rentals.booking_events;
create policy booking_events_select_office on rentals.booking_events
  for select to authenticated
  using ((select rentals.is_staff()));

drop policy if exists booking_events_select_own on rentals.booking_events;
create policy booking_events_select_own on rentals.booking_events
  for select to authenticated
  using (
    exists (
      select 1 from rentals.reservations r
      where r.id = booking_events.reservation_id and r.applicant_id = (select auth.uid())
    )
  );
