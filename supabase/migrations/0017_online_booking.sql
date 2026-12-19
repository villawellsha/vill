-- 0017_online_booking.sql
-- Build step 13: online booking (SPEC §5.5 rules 34, 35; §5.6 rules 42-50).
--
--   cancellation_policies   how much of a holding fee is returned, by days
--                           before move-in (rule 47)
--   reservations            booking code, policy snapshot, cost breakdown as
--                           shown, desired move-in date, check-in
--   start_booking           rules 42, 43, 44: a `pending_payment` reservation
--                           and its holding-fee order, in one transaction
--   order_mark_paid         rule 45: the confirmed fee activates the booking
--   reservation_close       rule 34: the refund due is opened automatically
--   activate_lease          rule 35: the fee is credited to the first rent charge
--   check_in                rule 49
--
-- Earlier objects are changed here with `create or replace`; no earlier
-- migration is edited. Nothing outside schema `rentals` is touched.
--
-- Choices made where the spec is silent (listed in the build report):
--   * No cancellation policy is seeded. Online booking is refused until an
--     admin saves and switches on a policy; until then visitors apply.
--   * A policy is a list of tiers {min_days, refund_percent}. The tier with
--     the largest min_days not above the days left before the desired move-in
--     date applies. The refund is rounded down to the centavo.
--   * Every reservation that becomes active gets a booking code, staff holds
--     included, so that check-in by code (rule 49) works for them too.
--   * One person has at most one unpaid booking checkout at a time.
--   * When the fee is larger than the first rent charge, the rest stays on
--     the lease as money not yet applied; staff apply it by hand.
--   * "The charges due at move-in" (rule 49) are the deposit, the advance,
--     the first rent charge, and anything else due by the lease's start date.

-- ---------------------------------------------------------------------------
-- cancellation_policies
-- ---------------------------------------------------------------------------

-- True when p_tiers is a list of 1 to 10 tiers, each with whole `min_days`
-- (0 to 365, no two the same, one of them 0) and `refund_percent` (0 to 100).
create or replace function rentals.policy_tiers_valid(p_tiers jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_tier jsonb;
  v_days integer[] := '{}';
begin
  if p_tiers is null or jsonb_typeof(p_tiers) <> 'array'
     or jsonb_array_length(p_tiers) not between 1 and 10 then
    return false;
  end if;
  for v_tier in select value from jsonb_array_elements(p_tiers) loop
    if jsonb_typeof(v_tier) <> 'object'
       or jsonb_typeof(v_tier -> 'min_days') is distinct from 'number'
       or jsonb_typeof(v_tier -> 'refund_percent') is distinct from 'number'
       or (v_tier ->> 'min_days') !~ '^[0-9]{1,3}$'
       or (v_tier ->> 'refund_percent') !~ '^[0-9]{1,3}$' then
      return false;
    end if;
    if (v_tier ->> 'min_days')::integer > 365 or (v_tier ->> 'refund_percent')::integer > 100
       or (v_tier ->> 'min_days')::integer = any (v_days) then
      return false;
    end if;
    v_days := v_days || (v_tier ->> 'min_days')::integer;
  end loop;
  return 0 = any (v_days);
end
$$;

revoke all on function rentals.policy_tiers_valid(jsonb) from public, anon, authenticated;

-- The percent of the fee returned when p_days are left before move-in.
-- A move-in date already past counts as zero days.
create or replace function rentals.policy_refund_percent(p_tiers jsonb, p_days integer)
returns integer
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    (
      select (t.value ->> 'refund_percent')::integer
      from jsonb_array_elements(p_tiers) as t(value)
      where (t.value ->> 'min_days')::integer <= greatest(coalesce(p_days, 0), 0)
      order by (t.value ->> 'min_days')::integer desc
      limit 1
    ),
    0
  )
$$;

revoke all on function rentals.policy_refund_percent(jsonb, integer) from public, anon, authenticated;

create table if not exists rentals.cancellation_policies (
  id uuid primary key default gen_random_uuid(),
  name text not null constraint cancellation_policies_name_length check (char_length(btrim(name)) between 1 and 100),
  -- [{"min_days": 7, "refund_percent": 100}, ...]
  tiers jsonb not null constraint cancellation_policies_tiers_check check (rentals.policy_tiers_valid(tiers)),
  active boolean not null default false,
  created_by uuid references rentals.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One policy is in force at a time.
create unique index if not exists cancellation_policies_one_active on rentals.cancellation_policies (active) where active;

drop trigger if exists cancellation_policies_touch on rentals.cancellation_policies;
create trigger cancellation_policies_touch
  before update on rentals.cancellation_policies
  for each row execute function rentals.touch();

-- An admin adds a policy (p_id null) or changes one. Switching one on
-- switches the others off. Reservations already made keep their snapshot
-- (rule 47), so a change here never reaches them.
create or replace function rentals.save_cancellation_policy(p_id uuid, p_name text, p_tiers jsonb, p_active boolean)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_before jsonb;
  v_id uuid := p_id;
begin
  if (select auth.uid()) is null or not (select rentals.is_admin()) then
    raise exception 'Only an admin can change cancellation policies.' using errcode = '42501';
  end if;
  if char_length(v_name) not between 1 and 100 then
    raise exception 'Give the policy a name of up to 100 characters.' using errcode = 'P0001';
  end if;
  if not rentals.policy_tiers_valid(p_tiers) then
    raise exception 'Each line needs whole days (0 to 365) and a percent (0 to 100), no two lines with the same days, and one line for 0 days.'
      using errcode = 'P0001';
  end if;
  if v_id is not null then
    select to_jsonb(c) into v_before from rentals.cancellation_policies c where c.id = v_id for update;
    if v_before is null then
      raise exception 'That policy could not be found.' using errcode = 'P0002';
    end if;
  end if;
  if coalesce(p_active, false) then
    update rentals.cancellation_policies c set active = false where c.active and c.id is distinct from v_id;
  end if;
  if v_id is null then
    insert into rentals.cancellation_policies (name, tiers, active, created_by)
    values (v_name, p_tiers, coalesce(p_active, false), (select auth.uid()))
    returning id into v_id;
  else
    update rentals.cancellation_policies c
    set name = v_name, tiers = p_tiers, active = coalesce(p_active, false)
    where c.id = v_id;
  end if;
  perform rentals.audit_write(
    'cancellation_policy.saved', 'cancellation_policies', v_id::text, v_before,
    jsonb_build_object('name', v_name, 'tiers', p_tiers, 'active', coalesce(p_active, false))
  );
  return v_id;
end
$$;

revoke all on function rentals.save_cancellation_policy(uuid, text, jsonb, boolean) from public, anon;
grant execute on function rentals.save_cancellation_policy(uuid, text, jsonb, boolean) to authenticated;

-- Row Level Security
--   everyone      : read the policy in force (it is shown before booking)
--   staff, admin  : read all
--   nobody writes directly; an admin goes through the function above
alter table rentals.cancellation_policies enable row level security;

revoke all on rentals.cancellation_policies from public, anon, authenticated;
grant select on rentals.cancellation_policies to anon, authenticated;
grant select, insert, update on rentals.cancellation_policies to app_rentals;

drop policy if exists cancellation_policies_select_active on rentals.cancellation_policies;
create policy cancellation_policies_select_active on rentals.cancellation_policies
  for select to anon, authenticated
  using (active);

drop policy if exists cancellation_policies_select_office on rentals.cancellation_policies;
create policy cancellation_policies_select_office on rentals.cancellation_policies
  for select to authenticated
  using ((select rentals.is_staff()));

-- ---------------------------------------------------------------------------
-- reservations: what online booking adds.
-- ---------------------------------------------------------------------------

alter table rentals.reservations add column if not exists booking_code text;
alter table rentals.reservations add column if not exists policy_snapshot jsonb;
alter table rentals.reservations add column if not exists cost_snapshot jsonb;
alter table rentals.reservations add column if not exists desired_move_in date;
alter table rentals.reservations add column if not exists checked_in_at timestamptz;
alter table rentals.reservations add column if not exists checked_in_by uuid;

alter table rentals.reservations drop constraint if exists reservations_checked_in_by_fk;
alter table rentals.reservations add constraint reservations_checked_in_by_fk
  foreign key (checked_in_by) references rentals.profiles (id) on delete set null;

-- Rule 46: eight characters from an alphabet with no 0, O, 1, I or L.
alter table rentals.reservations drop constraint if exists reservations_booking_code_check;
alter table rentals.reservations add constraint reservations_booking_code_check
  check (booking_code is null or booking_code ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$');

create unique index if not exists reservations_booking_code_unique on rentals.reservations (booking_code)
  where booking_code is not null;

-- A new booking code (rule 46). The characters come from a random uuid;
-- a code already in use is drawn again.
create or replace function rentals.booking_code_new()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_bytes bytea;
  v_code text;
  v_index integer;
begin
  loop
    -- Bytes 0-5 and 10-15 of a version-4 uuid are all random.
    v_bytes := uuid_send(gen_random_uuid());
    v_code := '';
    foreach v_index in array array[0, 1, 2, 3, 4, 5, 10, 11] loop
      v_code := v_code || substr(v_alphabet, get_byte(v_bytes, v_index) % 31 + 1, 1);
    end loop;
    exit when not exists (select 1 from rentals.reservations r where r.booking_code = v_code);
  end loop;
  return v_code;
end
$$;

revoke all on function rentals.booking_code_new() from public, anon, authenticated;

-- Rule 45: a reservation gets its code the moment it becomes active, and
-- keeps it for good.
create or replace function rentals.reservations_issue_code()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.booking_code is not null and new.booking_code is distinct from old.booking_code then
    raise exception 'A booking code never changes.' using errcode = 'P0001';
  end if;
  if new.status = 'active' and new.booking_code is null then
    new.booking_code := rentals.booking_code_new();
  end if;
  return new;
end
$$;

revoke all on function rentals.reservations_issue_code() from public, anon, authenticated;

drop trigger if exists reservations_issue_code on rentals.reservations;
create trigger reservations_issue_code
  before insert or update on rentals.reservations
  for each row execute function rentals.reservations_issue_code();

-- Holds made before this step that are still open, or became a lease, get a
-- code too, so their tenants can be checked in by code.
update rentals.reservations r
set booking_code = rentals.booking_code_new()
where r.booking_code is null and r.status in ('active', 'converted');

-- ---------------------------------------------------------------------------
-- Rules 42, 43, 44: starting a booking checkout.
--
-- The browser sends which listing and the person's details. The fee is read
-- here (rule 28). p_expected_fee_centavos is the fee the page showed: it is
-- only compared, and a difference refuses the booking, so the amount charged
-- is always the amount shown (rule 44).
-- Returns the order to pay.
-- ---------------------------------------------------------------------------

create or replace function rentals.start_booking(
  p_listing_id uuid,
  p_move_in date,
  p_stay_months integer,
  p_occupants integer,
  p_employer text,
  p_id_path text,
  p_consent boolean,
  p_expected_fee_centavos bigint
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
  v_target record;
  v_status text;
  v_published boolean;
  v_unit_published boolean := true;
  v_bookable boolean;
  v_fee bigint;
  v_rent bigint;
  v_deposit_months integer;
  v_advance_months integer;
  v_cost jsonb;
  v_policy rentals.cancellation_policies%rowtype;
  v_application uuid;
  v_move_in date;
  v_minutes integer := greatest(1, rentals.setting_number('order_expiry_minutes', 30))::integer;
  v_reservation uuid;
  v_order uuid;
begin
  if v_me is null or not exists (select 1 from rentals.profiles p where p.id = v_me) then
    raise exception 'Sign in to book.' using errcode = '42501';
  end if;

  select * into v_policy from rentals.cancellation_policies c where c.active;
  if not found then
    raise exception 'Online booking is not available right now. You can apply for this place instead.' using errcode = 'P0001';
  end if;

  select * into v_target from rentals.listing_target(p_listing_id);
  if not found then
    raise exception 'This place is no longer listed. Someone may have just reserved it.' using errcode = 'P0002';
  end if;

  -- The row is locked here, so two people booking the same place wait for
  -- each other and the second sees `reserved` (rule 43).
  v_status := rentals.status_locked(v_target.unit_id, v_target.bed_id);
  if v_target.unit_id is not null then
    select u.published, u.bookable_online, u.holding_fee_centavos, u.monthly_rent_centavos, u.deposit_months, u.advance_months
    into v_published, v_bookable, v_fee, v_rent, v_deposit_months, v_advance_months
    from rentals.units u where u.id = v_target.unit_id;
  else
    select b.published, b.bookable_online, b.holding_fee_centavos, b.monthly_rent_centavos, b.deposit_months, b.advance_months, u.published
    into v_published, v_bookable, v_fee, v_rent, v_deposit_months, v_advance_months, v_unit_published
    from rentals.beds b join rentals.units u on u.id = b.unit_id where b.id = v_target.bed_id;
  end if;
  if v_status <> 'available' then
    raise exception 'This place cannot be booked now. Someone may have just reserved it.' using errcode = 'P0001';
  end if;
  -- Rule 42
  if not (coalesce(v_published, false) and coalesce(v_unit_published, false) and coalesce(v_bookable, false) and coalesce(v_fee, 0) > 0) then
    raise exception 'This place cannot be booked online. You can apply for it instead.' using errcode = 'P0001';
  end if;
  v_cost := rentals.move_in_cost_breakdown(v_rent, v_deposit_months, v_advance_months, v_fee);
  if v_cost is null then
    raise exception 'This place cannot be booked online. You can apply for it instead.' using errcode = 'P0001';
  end if;
  if p_expected_fee_centavos is distinct from v_fee then
    raise exception 'The holding fee for this place has changed. Reload the page to see the current amount. Nothing was charged.'
      using errcode = 'P0001';
  end if;

  if exists (
    select 1 from rentals.reservations r where r.applicant_id = v_me and r.status = 'pending_payment'
  ) then
    raise exception 'You have a booking waiting for payment. Finish or cancel it under My bookings first.' using errcode = 'P0001';
  end if;
  -- SPEC §7: a ceiling on how many checkouts one person starts.
  if (select count(*) from rentals.orders o where o.payer_id = v_me and o.created_at > now() - interval '1 hour') >= 10 then
    raise exception 'You have started several payments in the last hour. Please wait an hour before starting another.' using errcode = 'P0001';
  end if;

  -- Rule 13: the open application for this place is used, or one is made.
  select a.id, a.desired_move_in into v_application, v_move_in
  from rentals.applications a
  where a.applicant_id = v_me and a.status in ('submitted', 'under_review')
    and a.unit_id is not distinct from v_target.unit_id and a.bed_id is not distinct from v_target.bed_id;
  if v_application is null then
    v_application := rentals.submit_application(p_listing_id, p_move_in, p_stay_months, p_occupants, p_employer, p_id_path, p_consent);
    v_move_in := p_move_in;
  end if;

  insert into rentals.reservations (
    unit_id, bed_id, status, applicant_id, application_id, source, fee_centavos, created_by,
    desired_move_in, cost_snapshot, policy_snapshot
  )
  values (
    v_target.unit_id, v_target.bed_id, 'pending_payment', v_me, v_application, 'online', v_fee, v_me,
    v_move_in, v_cost,
    jsonb_build_object('policy_id', v_policy.id, 'name', v_policy.name, 'tiers', v_policy.tiers, 'taken_at', now())
  )
  returning id into v_reservation;

  insert into rentals.orders (payer_id, purpose, reservation_id, total_centavos, expires_at)
  values (v_me, 'holding_fee', v_reservation, v_fee, now() + make_interval(mins => v_minutes))
  returning id into v_order;

  insert into rentals.order_items (order_id, reservation_id, description, amount_centavos)
  values (v_order, v_reservation, left('Holding fee: ' || coalesce(rentals.place_name(v_target.unit_id, v_target.bed_id), 'your booking'), 300), v_fee);

  return v_order;
end
$$;

revoke all on function rentals.start_booking(uuid, date, integer, integer, text, text, boolean, bigint) from public, anon;
grant execute on function rentals.start_booking(uuid, date, integer, integer, text, text, boolean, bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- Rule 34: what is returned when a reservation with a paid fee ends.
-- ---------------------------------------------------------------------------

-- The percent of the fee that goes back if the reservation ended today as
-- p_status. A staff decline is always all of it. A reservation with no
-- policy snapshot agreed to no deduction, so all of it goes back.
create or replace function rentals.reservation_refund_percent(p_reservation_id uuid, p_status text)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_status = 'declined' then 100
    when r.policy_snapshot is null or not rentals.policy_tiers_valid(r.policy_snapshot -> 'tiers') then 100
    else rentals.policy_refund_percent(
      r.policy_snapshot -> 'tiers',
      case when r.desired_move_in is null then 0 else r.desired_move_in - rentals.manila_today() end
    )
  end
  from rentals.reservations r where r.id = p_reservation_id
$$;

revoke all on function rentals.reservation_refund_percent(uuid, text) from public, anon, authenticated;

-- For the person's own "cancel" screen and for staff: what cancelling today
-- would return. Reads only; changes nothing.
create or replace function rentals.reservation_refund_preview(p_reservation_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
  v_row rentals.reservations%rowtype;
  v_paid bigint;
  v_percent integer;
begin
  select * into v_row from rentals.reservations r where r.id = p_reservation_id;
  if not found or v_me is null
     or not (coalesce(v_row.applicant_id = v_me, false) or coalesce((select rentals.is_staff()), false)) then
    raise exception 'That reservation could not be found.' using errcode = 'P0002';
  end if;
  select coalesce(sum(rentals.payment_refundable(p.id)), 0) into v_paid
  from rentals.payments p
  where p.reservation_id = p_reservation_id and p.status = 'confirmed' and p.lease_id is null;
  v_percent := rentals.reservation_refund_percent(p_reservation_id, 'cancelled');
  return jsonb_build_object(
    'paid_centavos', v_paid,
    'refund_percent', v_percent,
    'refund_centavos', v_paid * v_percent / 100,
    'days_before_move_in',
      case when v_row.desired_move_in is null then null else greatest(v_row.desired_move_in - rentals.manila_today(), 0) end
  );
end
$$;

revoke all on function rentals.reservation_refund_preview(uuid) from public, anon;
grant execute on function rentals.reservation_refund_preview(uuid) to authenticated;

-- Replaces the function of 0012. Ending a live reservation now also
--   * closes its unpaid checkout, so a payment that still arrives is
--     returned in full (rule 29), and
--   * opens the refund due on a paid holding fee (rule 34): all of it for a
--     decline, the policy snapshot's percent otherwise.
-- The refund is opened here, in the same transaction; the server sends it to
-- the gateway afterwards, and scheduled job 3 sends any that were not.
-- Internal: the callers check who may.
create or replace function rentals.reservation_close(p_reservation_id uuid, p_status text, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row rentals.reservations%rowtype;
  v_percent integer;
  v_order uuid;
  v_payment record;
  v_amount bigint;
begin
  if p_status not in ('expired', 'cancelled', 'declined') then
    raise exception 'A reservation ends as expired, cancelled or declined.' using errcode = '22023';
  end if;
  select * into v_row from rentals.reservations r where r.id = p_reservation_id for update;
  if not found or v_row.status not in ('pending_payment', 'active') then
    return;
  end if;
  -- Worked out before the status changes; it depends only on the snapshot and today's date.
  v_percent := rentals.reservation_refund_percent(p_reservation_id, p_status);

  update rentals.reservations r
  set status = p_status, closed_reason = left(btrim(coalesce(p_reason, '')), 1000), closed_at = now(), closed_by = (select auth.uid())
  where r.id = p_reservation_id;

  for v_order in
    select o.id from rentals.orders o where o.reservation_id = p_reservation_id and o.status = 'pending' for update
  loop
    perform rentals.order_set_status(v_order, case when p_status = 'expired' then 'expired' else 'cancelled' end);
  end loop;

  for v_payment in
    select p.id, p.method, p.gateway_payment_id, rentals.payment_refundable(p.id) as refundable
    from rentals.payments p
    where p.reservation_id = p_reservation_id and p.status = 'confirmed' and p.lease_id is null
    order by p.created_at, p.id
  loop
    v_amount := v_payment.refundable * v_percent / 100;
    if v_amount > 0 then
      perform rentals.refund_open(
        v_payment.id, v_amount,
        case p_status
          when 'declined' then 'Booking declined: holding fee returned in full'
          when 'expired' then 'Booking expired: holding fee returned under the cancellation policy (' || v_percent || '%)'
          else 'Booking cancelled: holding fee returned under the cancellation policy (' || v_percent || '%)'
        end,
        case when v_payment.method = 'gateway' and v_payment.gateway_payment_id is not null then 'gateway' else 'offline' end,
        true, ''
      );
    end if;
  end loop;
end
$$;

revoke all on function rentals.reservation_close(uuid, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Orders: a holding-fee order carries its reservation with it.
-- ---------------------------------------------------------------------------

-- Replaces the function of 0016: cancelling the checkout of a booking also
-- cancels the booking, and the place is free again (rule 8).
create or replace function rentals.cancel_order(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order rentals.orders%rowtype;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  select * into v_order from rentals.orders o where o.id = p_order_id for update;
  if not found or (v_order.payer_id <> (select auth.uid()) and not (select rentals.is_staff())) then
    raise exception 'That checkout could not be found.' using errcode = 'P0002';
  end if;
  if v_order.status <> 'pending' then
    raise exception 'This checkout is already %.', v_order.status using errcode = 'P0001';
  end if;
  perform rentals.order_set_status(p_order_id, 'cancelled');
  if v_order.reservation_id is not null then
    perform rentals.reservation_close(v_order.reservation_id, 'cancelled', 'The checkout was cancelled before paying');
  end if;
end
$$;

revoke all on function rentals.cancel_order(uuid) from public, anon;
grant execute on function rentals.cancel_order(uuid) to authenticated;

-- Replaces the function of 0016. Scheduled job 1 (SPEC §8.3): unpaid orders
-- past their time expire, and with them their `pending_payment` reservations
-- (rules 29, 43), so the place is available again and nothing was charged.
create or replace function rentals.expire_unpaid_orders(p_now timestamptz default null)
returns table (order_id uuid, payer_id uuid, gateway_reference text, purpose text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_order record;
begin
  for v_order in
    select o.id, o.payer_id, o.gateway_reference, o.purpose, o.reservation_id from rentals.orders o
    where o.status = 'pending' and o.expires_at <= v_now
    order by o.expires_at, o.id
    for update
  loop
    perform rentals.order_set_status(v_order.id, 'expired');
    if v_order.reservation_id is not null then
      perform rentals.reservation_close(v_order.reservation_id, 'expired', 'The holding fee was not paid in time');
    end if;
    order_id := v_order.id;
    payer_id := v_order.payer_id;
    gateway_reference := v_order.gateway_reference;
    purpose := v_order.purpose;
    return next;
  end loop;
end
$$;

revoke all on function rentals.expire_unpaid_orders(timestamptz) from public, anon, authenticated;
grant execute on function rentals.expire_unpaid_orders(timestamptz) to app_rentals;

-- Replaces the function of 0016. What changes (rule 45): when the order is
-- for a holding fee and is paid on time, the reservation becomes `active`,
-- its booking code is issued (trigger above) and the hold runs for the
-- `hold_days` of settings. A fee that arrives for a reservation that is no
-- longer waiting for payment is returned in full, like any late payment.
create or replace function rentals.order_mark_paid(
  p_reference text,
  p_gateway_payment_id text,
  p_amount_centavos bigint,
  p_paid_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order rentals.orders%rowtype;
  v_paid_at timestamptz := coalesce(p_paid_at, now());
  v_payment uuid;
  v_refund uuid;
  v_on_time boolean;
  v_reservation rentals.reservations%rowtype;
  v_days integer := greatest(1, rentals.setting_number('hold_days', 3))::integer;
begin
  if coalesce(btrim(p_reference), '') = '' or coalesce(btrim(p_gateway_payment_id), '') = '' then
    return jsonb_build_object('result', 'unknown_order');
  end if;
  select * into v_order from rentals.orders o where o.gateway_reference = p_reference for update;
  if not found then
    return jsonb_build_object('result', 'unknown_order');
  end if;
  if exists (select 1 from rentals.payments p where p.gateway_payment_id = p_gateway_payment_id) then
    return jsonb_build_object('result', 'duplicate_payment', 'order_id', v_order.id);
  end if;
  if p_amount_centavos is distinct from v_order.total_centavos then
    return jsonb_build_object('result', 'amount_mismatch', 'order_id', v_order.id);
  end if;

  v_on_time := v_order.status = 'pending' and v_paid_at <= v_order.expires_at;
  if v_order.reservation_id is not null then
    select * into v_reservation from rentals.reservations r where r.id = v_order.reservation_id for update;
    v_on_time := v_on_time and v_reservation.status = 'pending_payment';
  end if;

  insert into rentals.payments (
    order_id, lease_id, reservation_id, payer_id, method, amount_centavos, status,
    target_charge_ids, paid_on, gateway_payment_id, received_at
  )
  values (
    v_order.id, v_order.lease_id, v_order.reservation_id, v_order.payer_id, 'gateway', v_order.total_centavos, 'pending_review',
    coalesce((select array_agg(i.charge_id) from rentals.order_items i where i.order_id = v_order.id and i.charge_id is not null), '{}'),
    (v_paid_at at time zone 'Asia/Manila')::date, p_gateway_payment_id, v_paid_at
  )
  returning id into v_payment;

  if v_on_time then
    perform rentals.order_set_status(v_order.id, 'paid');
    perform rentals.payment_confirm(v_payment, true);
    if v_order.reservation_id is not null then
      update rentals.reservations r
      set status = 'active', hold_until = now() + make_interval(days => v_days)
      where r.id = v_order.reservation_id
      returning * into v_reservation;
      return jsonb_build_object(
        'result', 'paid', 'order_id', v_order.id, 'payment_id', v_payment, 'payer_id', v_order.payer_id,
        'reservation_id', v_reservation.id, 'booking_code', v_reservation.booking_code, 'hold_until', v_reservation.hold_until
      );
    end if;
    return jsonb_build_object('result', 'paid', 'order_id', v_order.id, 'payment_id', v_payment, 'payer_id', v_order.payer_id);
  end if;

  -- Rule 29: an expired (or cancelled, or already paid) order cannot be paid.
  if v_order.status = 'pending' then
    perform rentals.order_set_status(v_order.id, 'expired');
  end if;
  perform rentals.payment_confirm(v_payment, false);
  v_refund := rentals.refund_open(
    v_payment, v_order.total_centavos, 'Paid after the checkout had closed; returned in full', 'gateway', true, ''
  );
  -- The reservation of a checkout that ran out goes with it (rule 43). All of
  -- the money is already on its way back, so this opens no second refund.
  if v_order.reservation_id is not null and v_reservation.status = 'pending_payment' then
    perform rentals.reservation_close(v_order.reservation_id, 'expired', 'The holding fee was not paid in time');
  end if;
  return jsonb_build_object(
    'result', 'late_refunded', 'order_id', v_order.id, 'payment_id', v_payment, 'refund_id', v_refund, 'payer_id', v_order.payer_id
  );
end
$$;

revoke all on function rentals.order_mark_paid(text, text, bigint, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Rule 35: activating a lease from a reservation credits the holding fee to
-- the first rent charge, as a payment, once.
--
-- Replaces the function of 0013. The only changes are marked "step 13".
-- ---------------------------------------------------------------------------

create or replace function rentals.activate_lease(p_lease_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lease rentals.leases%rowtype;
  v_profile uuid;
  v_status text;
  v_hold record;
  v_held boolean := false;
  v_inquiry uuid;
  v_order uuid;
  v_fee record;
  v_first uuid;
  v_previous text;
begin
  if (select auth.uid()) is null or not (select rentals.is_staff()) then
    raise exception 'Only office staff can activate a lease.' using errcode = '42501';
  end if;
  select * into v_lease from rentals.leases l where l.id = p_lease_id for update;
  if not found then
    raise exception 'That lease could not be found.' using errcode = 'P0002';
  end if;
  if v_lease.status <> 'draft' then
    raise exception 'Only a draft lease can be activated.' using errcode = 'P0001';
  end if;
  if v_lease.tenant_id is null or v_lease.start_date is null or v_lease.end_date is null
     or coalesce(v_lease.monthly_rent_centavos, 0) <= 0 or v_lease.due_day is null
     or v_lease.deposit_centavos is null or v_lease.advance_centavos is null then
    raise exception 'Fill in the tenant, dates, rent, due day, deposit and advance before activating.' using errcode = 'P0001';
  end if;
  select t.profile_id into v_profile from rentals.tenants t where t.id = v_lease.tenant_id;

  v_status := rentals.status_locked(v_lease.unit_id, v_lease.bed_id);
  if exists (
    select 1 from rentals.leases o
    where o.status = 'active' and o.id <> p_lease_id
      and o.unit_id is not distinct from v_lease.unit_id and o.bed_id is not distinct from v_lease.bed_id
  ) then
    raise exception 'Another lease is active on this unit or bed. End it first.' using errcode = 'P0001';
  end if;

  select r.id, r.applicant_id into v_hold from rentals.reservations r
  where r.status in ('pending_payment', 'active')
    and r.unit_id is not distinct from v_lease.unit_id and r.bed_id is not distinct from v_lease.bed_id
  for update;
  if found then
    if v_hold.applicant_id is distinct from v_profile then
      raise exception 'This place is held for someone else. End that hold first.' using errcode = 'P0001';
    end if;
    v_held := true;
    update rentals.reservations r set status = 'converted', closed_at = now(), closed_by = (select auth.uid())
    where r.id = v_hold.id;
    update rentals.leases l set reservation_id = v_hold.id where l.id = p_lease_id;
    -- Step 13: a checkout still open for the fee is closed; the fee is no longer owed.
    for v_order in
      select o.id from rentals.orders o where o.reservation_id = v_hold.id and o.status = 'pending' for update
    loop
      perform rentals.order_set_status(v_order, 'cancelled');
    end loop;
  elsif v_status <> 'available' then
    raise exception 'This place cannot be leased now: it is not available.' using errcode = 'P0001';
  end if;

  -- The trigger of 0009 sets the unit or bed `occupied` (rule 3).
  update rentals.leases l set status = 'active', activated_at = now(), activated_by = (select auth.uid())
  where l.id = p_lease_id;

  if v_lease.deposit_centavos > 0 then
    insert into rentals.charges (lease_id, type, amount_centavos, due_date, description)
    values (p_lease_id, 'deposit', v_lease.deposit_centavos, v_lease.start_date, 'Security deposit');
  end if;
  if v_lease.advance_centavos > 0 then
    insert into rentals.charges (lease_id, type, amount_centavos, due_date, description)
    values (p_lease_id, 'advance', v_lease.advance_centavos, v_lease.start_date, 'Advance rent');
  end if;
  perform rentals.lease_sync_rent_charges(p_lease_id);

  -- Step 13, rule 35: the holding fee paid for the reservation becomes a
  -- payment on this lease, applied to its first rent charge. A fee that is
  -- being refunded has nothing left to credit and is left alone.
  if v_held then
    for v_fee in
      select p.id from rentals.payments p
      where p.reservation_id = v_hold.id and p.status = 'confirmed' and p.lease_id is null
        and rentals.payment_unapplied(p.id) > 0
      order by p.created_at, p.id
      for update
    loop
      v_previous := coalesce(current_setting('rentals.payment_rule', true), '');
      perform set_config('rentals.payment_rule', 'on', true);
      update rentals.payments p set lease_id = p_lease_id where p.id = v_fee.id;
      perform set_config('rentals.payment_rule', v_previous, true);

      select c.id into v_first from rentals.charges c
      where c.lease_id = p_lease_id and c.type = 'rent' and c.status in ('unpaid', 'partial')
      order by c.period_start, c.due_date, c.created_at, c.id
      limit 1;
      if v_first is not null then
        perform rentals.payment_apply(v_fee.id, array[v_first], false, 'rent');
      end if;
    end loop;
  end if;

  -- The inquiry this came from is won (rule 51).
  select a.inquiry_id into v_inquiry from rentals.applications a where a.id = v_lease.application_id;
  if v_inquiry is not null then
    perform set_config('rentals.inquiry_rule', 'lease', true);
    update rentals.inquiries i set status = 'won' where i.id = v_inquiry and i.status not in ('won', 'lost');
    perform set_config('rentals.inquiry_rule', '', true);
  end if;

  perform rentals.audit_write(
    'lease.activated', 'leases', p_lease_id::text, null,
    jsonb_build_object(
      'start_date', v_lease.start_date, 'end_date', v_lease.end_date,
      'monthly_rent_centavos', v_lease.monthly_rent_centavos, 'due_day', v_lease.due_day,
      'deposit_centavos', v_lease.deposit_centavos, 'advance_centavos', v_lease.advance_centavos
    )
  );
end
$$;

revoke all on function rentals.activate_lease(uuid) from public, anon;
grant execute on function rentals.activate_lease(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Rule 49: check-in by booking code.
--
-- Office staff, or a caretaker assigned to the property of the place. A
-- caretaker gets no read of the reservations table: these two functions
-- answer for one code at a time, with the least needed to greet the right
-- person. A code that does not exist and a code of another property give
-- the same answer.
-- ---------------------------------------------------------------------------

-- Internal: the booking behind a code, for a caller allowed to see it.
create or replace function rentals.booking_for_check_in(p_code text)
returns rentals.reservations
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_row rentals.reservations%rowtype;
  v_property uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  if v_code = '' then
    raise exception 'Enter the booking code.' using errcode = 'P0001';
  end if;
  select * into v_row from rentals.reservations r where r.booking_code = v_code;
  if found then
    v_property := case when v_row.unit_id is not null then rentals.unit_property(v_row.unit_id) else rentals.bed_property(v_row.bed_id) end;
  end if;
  if v_row.id is null
     or not (coalesce((select rentals.is_staff()), false) or coalesce(rentals.is_assigned_to(v_property), false)) then
    raise exception 'No booking has that code. Check the code and try again.' using errcode = 'P0002';
  end if;
  return v_row;
end
$$;

revoke all on function rentals.booking_for_check_in(text) from public, anon, authenticated;

-- What stands between a booking and check-in, in plain words; null when nothing does.
create or replace function rentals.check_in_problem(p_reservation_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_row rentals.reservations%rowtype;
  v_lease rentals.leases%rowtype;
  v_owed bigint;
begin
  select * into v_row from rentals.reservations r where r.id = p_reservation_id;
  if v_row.checked_in_at is not null then
    return 'This booking was already checked in.';
  end if;
  if v_row.status in ('expired', 'cancelled', 'declined') then
    return 'This booking has ended (' || v_row.status || '). It cannot be checked in.';
  end if;
  select * into v_lease from rentals.leases l where l.reservation_id = p_reservation_id and l.status = 'active';
  if not found then
    return 'The lease for this booking is not active yet. The office activates it first.';
  end if;
  -- The charges due at move-in are those of the move-in breakdown (rule 44):
  -- the deposit, the advance and the first rent charge, whatever day of the
  -- month that rent falls due, plus anything else due by the start date.
  select coalesce(sum(c.amount_centavos - c.paid_centavos), 0) into v_owed
  from rentals.charges c
  where c.lease_id = v_lease.id and c.status in ('unpaid', 'partial')
    and (
      c.due_date <= v_lease.start_date
      or c.type in ('deposit', 'advance')
      or c.id = (
        select f.id from rentals.charges f
        where f.lease_id = v_lease.id and f.type = 'rent' and f.status <> 'void'
        order by f.period_start, f.due_date, f.created_at, f.id
        limit 1
      )
    );
  if v_owed > 0 then
    return rentals.pesos(v_owed) || ' of the charges due at move-in is still unpaid. Check-in opens once it is paid.';
  end if;
  return null;
end
$$;

revoke all on function rentals.check_in_problem(uuid) from public, anon, authenticated;

-- Looks a booking up by its code, before checking in.
create or replace function rentals.check_in_lookup(p_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_row rentals.reservations%rowtype := rentals.booking_for_check_in(p_code);
  v_lease rentals.leases%rowtype;
  v_problem text := rentals.check_in_problem(v_row.id);
begin
  select * into v_lease from rentals.leases l where l.reservation_id = v_row.id and l.status = 'active';
  return jsonb_build_object(
    'booking_code', v_row.booking_code,
    'place', rentals.place_name(v_row.unit_id, v_row.bed_id),
    'name', coalesce(
      (select nullif(t.legal_name, '') from rentals.tenants t where t.id = v_lease.tenant_id),
      (select nullif(p.full_name, '') from rentals.profiles p where p.id = v_row.applicant_id),
      ''
    ),
    'status', v_row.status,
    'move_in', coalesce(v_lease.start_date, v_row.desired_move_in),
    'checked_in_at', v_row.checked_in_at,
    'ready', v_problem is null,
    'problem', v_problem
  );
end
$$;

revoke all on function rentals.check_in_lookup(text) from public, anon;
grant execute on function rentals.check_in_lookup(text) to authenticated;

-- Checks the tenant in. Refused until the lease is active and the charges
-- due at move-in (see rentals.check_in_problem) are paid.
create or replace function rentals.check_in(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row rentals.reservations%rowtype := rentals.booking_for_check_in(p_code);
  v_problem text;
begin
  -- Locked, so two people checking the same booking in wait for each other.
  select * into v_row from rentals.reservations r where r.id = v_row.id for update;
  v_problem := rentals.check_in_problem(v_row.id);
  if v_problem is not null then
    raise exception '%', v_problem using errcode = 'P0001';
  end if;
  update rentals.reservations r
  set checked_in_at = now(), checked_in_by = (select auth.uid())
  where r.id = v_row.id;
  insert into rentals.booking_events (reservation_id, event, actor_id, note)
  values (v_row.id, 'checked_in', (select auth.uid()), '');
  perform rentals.audit_write('reservation.checked_in', 'reservations', v_row.id::text, null, jsonb_build_object('checked_in_at', now()));
  return jsonb_build_object(
    'reservation_id', v_row.id, 'applicant_id', v_row.applicant_id,
    'place', rentals.place_name(v_row.unit_id, v_row.bed_id), 'booking_code', v_row.booking_code
  );
end
$$;

revoke all on function rentals.check_in(text) from public, anon;
grant execute on function rentals.check_in(text) to authenticated;
