-- Triple R Rentals · build step 7 · leads and viewings: inquiries,
-- viewing_slots, viewings. SPEC §5.6, rule 51.
--
-- No business data is created here.
--
-- Who does what:
--   * A visitor (signed in or not) sends a question or books a viewing from a
--     listing page. They have no privilege on these tables: the two functions
--     rentals.submit_inquiry() and rentals.book_viewing() are their only way
--     in, and each checks the listing is on show (rule 4), that consent to the
--     privacy notice was given, and a rate limit.
--   * Office staff (staff, admin) work the inquiry board and the viewing
--     calendar directly; the triggers below hold rule 51 on every path.
--   * A caretaker has no access to leads (SPEC §6.3).
--   * A signed-in person can read the inquiries and viewings that are their own.

-- "Today" always means the Manila date (SPEC §2).
create or replace function rentals.manila_today()
returns date
language sql
stable
set search_path = ''
as $$
  select (now() at time zone 'Asia/Manila')::date
$$;

revoke all on function rentals.manila_today() from public;
grant execute on function rentals.manila_today() to anon, authenticated, app_rentals;

-- ---------------------------------------------------------------------------
-- inquiries
-- ---------------------------------------------------------------------------

create table if not exists rentals.inquiries (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid references rentals.profiles (id) on delete set null,  -- set when the sender was signed in
  name text not null constraint inquiries_name_check check (char_length(btrim(name)) between 1 and 200),
  mobile text not null default '' constraint inquiries_mobile_length check (char_length(mobile) <= 40),
  email text not null default '' constraint inquiries_email_length check (char_length(email) <= 320),
  -- The last ten digits, so that 0917…, 917… and +63 917… are the same person.
  mobile_key text generated always as (right(regexp_replace(mobile, '[^0-9]', '', 'g'), 10)) stored,
  unit_id uuid references rentals.units (id) on delete set null,
  bed_id uuid references rentals.beds (id) on delete set null,
  message text not null default '' constraint inquiries_message_length check (char_length(message) <= 2000),
  source text not null default 'website'
    constraint inquiries_source_check check (source in ('website', 'walk_in', 'phone', 'social', 'referral', 'other')),
  status text not null default 'new'
    constraint inquiries_status_check check (status in ('new', 'contacted', 'viewing', 'applied', 'won', 'lost')),
  assigned_to uuid references rentals.profiles (id) on delete set null,
  lost_reason text not null default '' constraint inquiries_lost_reason_length check (char_length(lost_reason) <= 500),
  notes text not null default '' constraint inquiries_notes_length check (char_length(notes) <= 2000),  -- staff only
  consent_at timestamptz,  -- when the sender agreed to the privacy notice; null when staff typed it in
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid,
  constraint inquiries_one_target check (num_nonnulls(unit_id, bed_id) <= 1),
  constraint inquiries_contact_check check (btrim(mobile) <> '' or btrim(email) <> ''),
  -- Rule 51: marking it lost needs a reason.
  constraint inquiries_lost_needs_reason check (status <> 'lost' or char_length(btrim(lost_reason)) >= 3)
);

create index if not exists inquiries_status_idx on rentals.inquiries (status, created_at desc);
create index if not exists inquiries_profile_idx on rentals.inquiries (profile_id);
create index if not exists inquiries_email_idx on rentals.inquiries (lower(email));
create index if not exists inquiries_mobile_key_idx on rentals.inquiries (mobile_key);
create index if not exists inquiries_assigned_idx on rentals.inquiries (assigned_to);

drop trigger if exists inquiries_stamp on rentals.inquiries;
create trigger inquiries_stamp
  before insert on rentals.inquiries
  for each row execute function rentals.stamp_insert();

drop trigger if exists inquiries_touch on rentals.inquiries;
create trigger inquiries_touch
  before update on rentals.inquiries
  for each row execute function rentals.touch_actor();

-- Rule 51: an inquiry moves through new, contacted, viewing, applied, won or
-- lost. Held on every path:
--   * it only moves forward (new → contacted → viewing → applied → won);
--   * `lost` can be set from any stage but `won`, and needs a reason;
--   * a lost inquiry can be reopened, to `contacted` only;
--   * `won` is set only by a lease activation (rule 14), never by hand;
--   * it is assigned to office staff only.
create or replace function rentals.inquiries_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rank constant jsonb := '{"new": 1, "contacted": 2, "viewing": 3, "applied": 4, "won": 5}';
  v_rule text := coalesce(current_setting('rentals.inquiry_rule', true), '');
begin
  if tg_op = 'INSERT' then
    if new.status not in ('new', 'contacted', 'viewing') then
      raise exception 'A new inquiry starts as New, Contacted or Viewing.' using errcode = 'P0001';
    end if;
  elsif new.status is distinct from old.status then
    if old.status = 'won' then
      raise exception 'This inquiry was won: it became a lease, and its stage no longer changes.' using errcode = 'P0001';
    end if;
    if new.status = 'won' then
      if v_rule <> 'lease' then
        raise exception 'An inquiry becomes Won only when its lease is activated.' using errcode = 'P0001';
      end if;
    elsif new.status = 'lost' then
      if char_length(btrim(new.lost_reason)) < 3 then
        raise exception 'Give a reason for marking this inquiry lost.' using errcode = 'P0001';
      end if;
    elsif old.status = 'lost' then
      if new.status <> 'contacted' then
        raise exception 'A lost inquiry can be reopened as Contacted only.' using errcode = 'P0001';
      end if;
    elsif (v_rank ->> new.status)::integer <= (v_rank ->> old.status)::integer then
      raise exception 'An inquiry only moves forward: New, Contacted, Viewing, Applied.' using errcode = 'P0001';
    end if;
  end if;

  if new.status <> 'lost' then
    new.lost_reason := '';
  end if;

  if new.assigned_to is not null and (tg_op = 'INSERT' or new.assigned_to is distinct from old.assigned_to)
     and not exists (select 1 from rentals.profiles p where p.id = new.assigned_to and p.role in ('staff', 'admin')) then
    raise exception 'An inquiry can be assigned to office staff only.' using errcode = 'P0001';
  end if;

  -- Rule 1: a question about a room rented by the bed is about one of its beds, or about no place in particular.
  if new.unit_id is not null and (tg_op = 'INSERT' or new.unit_id is distinct from old.unit_id)
     and exists (select 1 from rentals.units u where u.id = new.unit_id and u.rent_mode = 'by_bed') then
    raise exception 'That unit is rented by the bed. Choose one of its beds instead.' using errcode = 'P0001';
  end if;
  return new;
end
$$;

revoke all on function rentals.inquiries_guard() from public, anon, authenticated;

drop trigger if exists inquiries_guard on rentals.inquiries;
create trigger inquiries_guard
  before insert or update on rentals.inquiries
  for each row execute function rentals.inquiries_guard();

-- ---------------------------------------------------------------------------
-- viewing_slots: when a property can be seen, and by how many people.
-- ---------------------------------------------------------------------------

create table if not exists rentals.viewing_slots (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references rentals.properties (id) on delete restrict,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  capacity integer not null default 1 constraint viewing_slots_capacity_check check (capacity between 1 and 50),
  staff_id uuid references rentals.profiles (id) on delete set null,  -- who shows the place
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid,
  constraint viewing_slots_time_check check (ends_at > starts_at and ends_at <= starts_at + interval '12 hours')
);

create index if not exists viewing_slots_property_idx on rentals.viewing_slots (property_id, starts_at);
create index if not exists viewing_slots_starts_idx on rentals.viewing_slots (starts_at);

drop trigger if exists viewing_slots_stamp on rentals.viewing_slots;
create trigger viewing_slots_stamp
  before insert on rentals.viewing_slots
  for each row execute function rentals.stamp_insert();

drop trigger if exists viewing_slots_touch on rentals.viewing_slots;
create trigger viewing_slots_touch
  before update on rentals.viewing_slots
  for each row execute function rentals.touch_actor();

-- ---------------------------------------------------------------------------
-- viewings: one person's place in one slot.
-- ---------------------------------------------------------------------------

create table if not exists rentals.viewings (
  id uuid primary key default gen_random_uuid(),
  inquiry_id uuid not null references rentals.inquiries (id) on delete restrict,
  slot_id uuid not null references rentals.viewing_slots (id) on delete restrict,
  status text not null default 'booked'
    constraint viewings_status_check check (status in ('booked', 'done', 'no_show', 'cancelled')),
  note text not null default '' constraint viewings_note_length check (char_length(note) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid
);

create unique index if not exists viewings_one_booking_per_slot on rentals.viewings (inquiry_id, slot_id) where status = 'booked';
create index if not exists viewings_slot_idx on rentals.viewings (slot_id);
create index if not exists viewings_inquiry_idx on rentals.viewings (inquiry_id);

drop trigger if exists viewings_stamp on rentals.viewings;
create trigger viewings_stamp
  before insert on rentals.viewings
  for each row execute function rentals.stamp_insert();

drop trigger if exists viewings_touch on rentals.viewings;
create trigger viewings_touch
  before update on rentals.viewings
  for each row execute function rentals.touch_actor();

-- A slot that people are booked into keeps its time and place, and cannot
-- shrink below the number already booked. Only office staff show a place.
create or replace function rentals.viewing_slots_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_booked integer;
begin
  if new.staff_id is not null and (tg_op = 'INSERT' or new.staff_id is distinct from old.staff_id)
     and not exists (select 1 from rentals.profiles p where p.id = new.staff_id and p.role in ('staff', 'admin')) then
    raise exception 'Only office staff can be named to show a place.' using errcode = 'P0001';
  end if;
  if tg_op = 'UPDATE' then
    select count(*) into v_booked from rentals.viewings v where v.slot_id = new.id and v.status = 'booked';
    if v_booked > 0 and (new.starts_at <> old.starts_at or new.ends_at <> old.ends_at or new.property_id <> old.property_id) then
      raise exception 'People are booked into this slot, so its time and property cannot change. Cancel their viewings first.'
        using errcode = 'P0001';
    end if;
    if new.capacity < v_booked then
      raise exception 'This slot already has % booked. Its capacity cannot go below that.', v_booked using errcode = 'P0001';
    end if;
  end if;
  return new;
end
$$;

revoke all on function rentals.viewing_slots_guard() from public, anon, authenticated;

drop trigger if exists viewing_slots_guard on rentals.viewing_slots;
create trigger viewing_slots_guard
  before insert or update on rentals.viewing_slots
  for each row execute function rentals.viewing_slots_guard();

-- Rule 51: a slot cannot take more bookings than its capacity, and a person
-- cannot hold two viewings at the same time. Held on every path.
--
-- "The same person" is the same login, the same email address, or the same
-- mobile number. Two bookings wait for each other on the slot row (capacity)
-- and on a lock per person (overlap), so two requests at the same moment
-- cannot both get the last place.
create or replace function rentals.viewings_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slot rentals.viewing_slots%rowtype;
  v_inquiry rentals.inquiries%rowtype;
  v_booked integer;
begin
  if tg_op = 'UPDATE' then
    if new.inquiry_id <> old.inquiry_id or new.slot_id <> old.slot_id then
      raise exception 'A viewing cannot be moved. Cancel it and book another.' using errcode = 'P0001';
    end if;
    if new.status = old.status then
      return new;
    end if;
    if old.status = 'cancelled' or new.status = 'booked' then
      raise exception 'A viewing that was cancelled or held cannot be booked again. Book a new one.' using errcode = 'P0001';
    end if;
    return new;
  end if;

  if new.status <> 'booked' then
    raise exception 'A new viewing starts as booked.' using errcode = 'P0001';
  end if;

  select * into v_slot from rentals.viewing_slots s where s.id = new.slot_id for update;
  if not found then
    raise exception 'That viewing time does not exist.' using errcode = 'P0002';
  end if;
  if v_slot.ends_at <= now() then
    raise exception 'That viewing time has passed. Choose another.' using errcode = 'P0001';
  end if;

  select * into v_inquiry from rentals.inquiries i where i.id = new.inquiry_id;
  if v_inquiry.status in ('won', 'lost') then
    raise exception 'This inquiry is closed, so no viewing can be booked for it.' using errcode = 'P0001';
  end if;

  select count(*) into v_booked from rentals.viewings v where v.slot_id = new.slot_id and v.status = 'booked';
  if v_booked >= v_slot.capacity then
    raise exception 'That viewing time is full. Choose another.' using errcode = 'P0001';
  end if;

  -- One at a time per person.
  if v_inquiry.profile_id is not null then
    perform pg_advisory_xact_lock(hashtext('rentals.viewer.' || v_inquiry.profile_id::text));
  end if;
  if btrim(v_inquiry.email) <> '' then
    perform pg_advisory_xact_lock(hashtext('rentals.viewer.' || lower(btrim(v_inquiry.email))));
  end if;
  if v_inquiry.mobile_key <> '' then
    perform pg_advisory_xact_lock(hashtext('rentals.viewer.' || v_inquiry.mobile_key));
  end if;

  if exists (
    select 1
    from rentals.viewings v
    join rentals.viewing_slots s on s.id = v.slot_id
    join rentals.inquiries i on i.id = v.inquiry_id
    where v.status = 'booked'
      and s.starts_at < v_slot.ends_at and s.ends_at > v_slot.starts_at
      and (
        i.id = v_inquiry.id
        or (v_inquiry.profile_id is not null and i.profile_id = v_inquiry.profile_id)
        or (btrim(v_inquiry.email) <> '' and lower(btrim(i.email)) = lower(btrim(v_inquiry.email)))
        or (v_inquiry.mobile_key <> '' and i.mobile_key = v_inquiry.mobile_key)
      )
  ) then
    raise exception 'This person already has a viewing at that time. Choose another time, or cancel the other viewing first.'
      using errcode = 'P0001';
  end if;
  return new;
end
$$;

revoke all on function rentals.viewings_guard() from public, anon, authenticated;

drop trigger if exists viewings_guard on rentals.viewings;
create trigger viewings_guard
  before insert or update on rentals.viewings
  for each row execute function rentals.viewings_guard();

-- Booking a viewing moves the inquiry on to `viewing`.
create or replace function rentals.viewings_advance_inquiry()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update rentals.inquiries i set status = 'viewing'
  where i.id = new.inquiry_id and i.status in ('new', 'contacted');
  return new;
end
$$;

revoke all on function rentals.viewings_advance_inquiry() from public, anon, authenticated;

drop trigger if exists viewings_advance_inquiry on rentals.viewings;
create trigger viewings_advance_inquiry
  after insert on rentals.viewings
  for each row execute function rentals.viewings_advance_inquiry();

-- ---------------------------------------------------------------------------
-- What a visitor can do: three functions, nothing else.
-- ---------------------------------------------------------------------------

-- The unit, bed and property behind a listing id, only while it is on show (rule 4).
create or replace function rentals.listing_target(p_listing_id uuid)
returns table (unit_id uuid, bed_id uuid, property_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, null::uuid, u.property_id
  from rentals.units u
  where u.id = p_listing_id and u.rent_mode = 'whole' and rentals.is_listed(u.published, u.status, u.available_from)
  union all
  select null::uuid, b.id, u.property_id
  from rentals.beds b
  join rentals.units u on u.id = b.unit_id
  where b.id = p_listing_id and u.rent_mode = 'by_bed' and u.published
    and rentals.is_listed(b.published, b.status, b.available_from)
$$;

revoke all on function rentals.listing_target(uuid) from public, anon, authenticated;

-- Checks what a visitor typed, and the rate limit (SPEC §7): at most five
-- messages an hour from one email address or mobile number, and a ceiling on
-- messages from the public site as a whole. Raises a plain sentence.
create or replace function rentals.inquiry_check_input(
  p_name text,
  p_mobile text,
  p_email text,
  p_message text,
  p_consent boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_mobile_key text := right(regexp_replace(coalesce(p_mobile, ''), '[^0-9]', '', 'g'), 10);
begin
  if p_consent is not true then
    raise exception 'Tick the box to agree to the privacy notice before sending.' using errcode = 'P0001';
  end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 200 then
    raise exception 'Enter your name.' using errcode = 'P0001';
  end if;
  if v_email = '' and btrim(coalesce(p_mobile, '')) = '' then
    raise exception 'Enter a mobile number or an email address, so that we can reply.' using errcode = 'P0001';
  end if;
  if v_email <> '' and (char_length(v_email) > 320 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$') then
    raise exception 'That email address does not look right.' using errcode = 'P0001';
  end if;
  if btrim(coalesce(p_mobile, '')) <> '' and (char_length(p_mobile) > 40 or char_length(v_mobile_key) < 7) then
    raise exception 'That mobile number does not look right.' using errcode = 'P0001';
  end if;
  if char_length(coalesce(p_message, '')) > 2000 then
    raise exception 'Keep the message to 2,000 characters or fewer.' using errcode = 'P0001';
  end if;

  if (
    select count(*) from rentals.inquiries i
    where i.source = 'website' and i.created_at > now() - interval '1 hour'
      and ((v_email <> '' and lower(i.email) = v_email) or (v_mobile_key <> '' and i.mobile_key = v_mobile_key))
  ) >= 5 then
    raise exception 'You have sent several messages in the last hour. We have them. Please wait a while before sending another.'
      using errcode = 'P0001';
  end if;
  if (
    select count(*) from rentals.inquiries i
    where i.source = 'website' and i.created_at > now() - interval '1 hour'
  ) >= 300 then
    raise exception 'We are receiving a lot of messages right now. Please try again in an hour.' using errcode = 'P0001';
  end if;
end
$$;

revoke all on function rentals.inquiry_check_input(text, text, text, text, boolean) from public, anon, authenticated;

-- "Ask a question" on a listing page.
create or replace function rentals.submit_inquiry(
  p_listing_id uuid,
  p_name text,
  p_mobile text,
  p_email text,
  p_message text,
  p_consent boolean
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target record;
  v_id uuid;
begin
  select * into v_target from rentals.listing_target(p_listing_id);
  if not found then
    raise exception 'This place is no longer listed, so the message was not sent.' using errcode = 'P0002';
  end if;
  if char_length(btrim(coalesce(p_message, ''))) < 3 then
    raise exception 'Type your question.' using errcode = 'P0001';
  end if;
  perform rentals.inquiry_check_input(p_name, p_mobile, p_email, p_message, p_consent);

  insert into rentals.inquiries (profile_id, name, mobile, email, unit_id, bed_id, message, source, status, consent_at)
  values (
    (select auth.uid()), btrim(p_name), btrim(coalesce(p_mobile, '')), lower(btrim(coalesce(p_email, ''))),
    v_target.unit_id, v_target.bed_id, btrim(p_message), 'website', 'new', now()
  )
  returning id into v_id;
  return v_id;
end
$$;

revoke all on function rentals.submit_inquiry(uuid, text, text, text, text, boolean) from public;
grant execute on function rentals.submit_inquiry(uuid, text, text, text, text, boolean) to anon, authenticated;

-- The viewing times a visitor can choose for a listing: still to come, with a place left.
create or replace function rentals.open_viewing_slots(p_listing_id uuid)
returns table (slot_id uuid, starts_at timestamptz, ends_at timestamptz, places_left integer)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.starts_at, s.ends_at,
         (s.capacity - (select count(*) from rentals.viewings v where v.slot_id = s.id and v.status = 'booked'))::integer
  from rentals.viewing_slots s
  where s.property_id = (select t.property_id from rentals.listing_target(p_listing_id) t)
    and s.starts_at > now()
    and s.capacity > (select count(*) from rentals.viewings v where v.slot_id = s.id and v.status = 'booked')
  order by s.starts_at
  limit 60
$$;

revoke all on function rentals.open_viewing_slots(uuid) from public;
grant execute on function rentals.open_viewing_slots(uuid) to anon, authenticated;

-- "Schedule a viewing" on a listing page: the inquiry and the viewing, together or not at all.
create or replace function rentals.book_viewing(
  p_listing_id uuid,
  p_slot_id uuid,
  p_name text,
  p_mobile text,
  p_email text,
  p_message text,
  p_consent boolean
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_target record;
  v_slot rentals.viewing_slots%rowtype;
  v_inquiry_id uuid;
  v_viewing_id uuid;
begin
  select * into v_target from rentals.listing_target(p_listing_id);
  if not found then
    raise exception 'This place is no longer listed, so the viewing was not booked.' using errcode = 'P0002';
  end if;
  select * into v_slot from rentals.viewing_slots s where s.id = p_slot_id and s.property_id = v_target.property_id;
  if not found then
    raise exception 'Choose one of the viewing times shown.' using errcode = 'P0001';
  end if;
  if v_slot.starts_at <= now() then
    raise exception 'That viewing time has passed. Choose another.' using errcode = 'P0001';
  end if;
  perform rentals.inquiry_check_input(p_name, p_mobile, p_email, p_message, p_consent);

  -- A signed-in person who already asked about this place keeps one inquiry.
  if v_uid is not null then
    select i.id into v_inquiry_id
    from rentals.inquiries i
    where i.profile_id = v_uid and i.status in ('new', 'contacted', 'viewing')
      and i.unit_id is not distinct from v_target.unit_id and i.bed_id is not distinct from v_target.bed_id
    order by i.created_at desc
    limit 1;
  end if;
  if v_inquiry_id is null then
    insert into rentals.inquiries (profile_id, name, mobile, email, unit_id, bed_id, message, source, status, consent_at)
    values (
      v_uid, btrim(p_name), btrim(coalesce(p_mobile, '')), lower(btrim(coalesce(p_email, ''))),
      v_target.unit_id, v_target.bed_id, btrim(coalesce(p_message, '')), 'website', 'new', now()
    )
    returning id into v_inquiry_id;
  end if;

  insert into rentals.viewings (inquiry_id, slot_id) values (v_inquiry_id, p_slot_id) returning id into v_viewing_id;
  return v_viewing_id;
end
$$;

revoke all on function rentals.book_viewing(uuid, uuid, text, text, text, text, boolean) from public;
grant execute on function rentals.book_viewing(uuid, uuid, text, text, text, text, boolean) to anon, authenticated;

-- True when the inquiry belongs to the caller's own login. For the policy on viewings.
create or replace function rentals.is_own_inquiry(p_inquiry_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from rentals.inquiries i
    where i.id = p_inquiry_id and i.profile_id is not null and i.profile_id = (select auth.uid())
  )
$$;

revoke all on function rentals.is_own_inquiry(uuid) from public, anon;
grant execute on function rentals.is_own_inquiry(uuid) to authenticated, app_rentals;

-- ---------------------------------------------------------------------------
-- Row Level Security
--
-- inquiries
--   staff, admin : read all; add; edit (never who sent it or their consent)
--   signed in    : read the ones sent from their own login
--   caretaker, visitor : nothing
--   nobody       : delete
-- viewing_slots
--   staff, admin : read, add, edit; delete one that never had a viewing
--   others       : nothing (a visitor is shown open times by open_viewing_slots())
-- viewings
--   staff, admin : read all; book; set the outcome and a note
--   signed in    : read their own
--   nobody       : delete
-- ---------------------------------------------------------------------------

alter table rentals.inquiries enable row level security;

revoke all on rentals.inquiries from public, anon, authenticated;
grant select on rentals.inquiries to authenticated;
grant insert (name, mobile, email, unit_id, bed_id, message, source, status, assigned_to, notes)
  on rentals.inquiries to authenticated;
grant update (name, mobile, email, unit_id, bed_id, message, source, status, assigned_to, lost_reason, notes)
  on rentals.inquiries to authenticated;
grant select, insert, update on rentals.inquiries to app_rentals;

drop policy if exists inquiries_select_office on rentals.inquiries;
create policy inquiries_select_office on rentals.inquiries
  for select to authenticated
  using ((select rentals.is_staff()));

drop policy if exists inquiries_select_own on rentals.inquiries;
create policy inquiries_select_own on rentals.inquiries
  for select to authenticated
  using (profile_id = (select auth.uid()));

drop policy if exists inquiries_insert_office on rentals.inquiries;
create policy inquiries_insert_office on rentals.inquiries
  for insert to authenticated
  with check ((select rentals.is_staff()));

drop policy if exists inquiries_update_office on rentals.inquiries;
create policy inquiries_update_office on rentals.inquiries
  for update to authenticated
  using ((select rentals.is_staff()))
  with check ((select rentals.is_staff()));

alter table rentals.viewing_slots enable row level security;

revoke all on rentals.viewing_slots from public, anon, authenticated;
grant select, delete on rentals.viewing_slots to authenticated;
grant insert (property_id, starts_at, ends_at, capacity, staff_id) on rentals.viewing_slots to authenticated;
grant update (starts_at, ends_at, capacity, staff_id) on rentals.viewing_slots to authenticated;
grant select, insert, update, delete on rentals.viewing_slots to app_rentals;

drop policy if exists viewing_slots_select_office on rentals.viewing_slots;
create policy viewing_slots_select_office on rentals.viewing_slots
  for select to authenticated
  using ((select rentals.is_staff()));

drop policy if exists viewing_slots_insert_office on rentals.viewing_slots;
create policy viewing_slots_insert_office on rentals.viewing_slots
  for insert to authenticated
  with check ((select rentals.is_staff()));

drop policy if exists viewing_slots_update_office on rentals.viewing_slots;
create policy viewing_slots_update_office on rentals.viewing_slots
  for update to authenticated
  using ((select rentals.is_staff()))
  with check ((select rentals.is_staff()));

drop policy if exists viewing_slots_delete_office on rentals.viewing_slots;
create policy viewing_slots_delete_office on rentals.viewing_slots
  for delete to authenticated
  using ((select rentals.is_staff()));

alter table rentals.viewings enable row level security;

revoke all on rentals.viewings from public, anon, authenticated;
grant select on rentals.viewings to authenticated;
grant insert (inquiry_id, slot_id, note) on rentals.viewings to authenticated;
grant update (status, note) on rentals.viewings to authenticated;
grant select, insert, update on rentals.viewings to app_rentals;

drop policy if exists viewings_select_office on rentals.viewings;
create policy viewings_select_office on rentals.viewings
  for select to authenticated
  using ((select rentals.is_staff()));

drop policy if exists viewings_select_own on rentals.viewings;
create policy viewings_select_own on rentals.viewings
  for select to authenticated
  using (rentals.is_own_inquiry(inquiry_id));

drop policy if exists viewings_insert_office on rentals.viewings;
create policy viewings_insert_office on rentals.viewings
  for insert to authenticated
  with check ((select rentals.is_staff()));

drop policy if exists viewings_update_office on rentals.viewings;
create policy viewings_update_office on rentals.viewings
  for update to authenticated
  using ((select rentals.is_staff()))
  with check ((select rentals.is_staff()));
