-- Triple R Rentals · build step 9 · leasing.
--
-- tenants, the rest of leases (started in 0009), charges, lease_requests, and
-- the rules that tie them together:
--
--   rule 13  approving an application creates the tenant (if needed) and one
--            draft lease prefilled from the unit or bed
--   rule 14  activating a lease, in one transaction
--   rule 15  one rent charge per calendar month, a part month by the day
--   rule 16  a charge's status is never set by hand
--   rule 17  after activation a lease's terms do not change in place
--   rule 18  notice to vacate
--   rule 19  ending a lease
--   rule 52  a tenant asks to extend or to move out early
--
-- Not here yet, each with the step that owns it: the move-in checklist of
-- rule 14 and the move-out checklist of rule 19 (step 15), payments and the
-- recomputing of a charge's status (step 10), the holding fee credited on
-- activation (step 13), `maintenance` after a lease ends while a blocking
-- ticket is open (step 16).
--
-- Every write goes through a function below; no role writes these tables
-- directly.

-- ---------------------------------------------------------------------------
-- Settings for leasing (SPEC §11, item 8). The same defaults are in
-- lib/settings; tests/db/settings.test.ts fails when the two differ.
-- ---------------------------------------------------------------------------

insert into rentals.settings (key, value, is_public) values
  ('lease_ending_alert_days',     '30'::jsonb, false),  -- alert this many days before a lease ends
  ('notice_period_days',          '30'::jsonb, false),  -- a tenant's early move-out request needs this much notice
  ('extension_fee_centavos',      '0'::jsonb,  false),
  ('early_move_out_fee_centavos', '0'::jsonb,  false)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- tenants: one row per person who rents, made when their first application
-- is approved.
-- ---------------------------------------------------------------------------

create table if not exists rentals.tenants (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references rentals.profiles (id) on delete restrict,
  legal_name text not null default '' constraint tenants_legal_name_length check (char_length(legal_name) <= 200),
  mobile text not null default '' constraint tenants_mobile_length check (char_length(mobile) <= 40),
  emergency_contact text not null default ''
    constraint tenants_emergency_contact_length check (char_length(emergency_contact) <= 300),
  -- Object name in the private bucket, under the tenant's own folder.
  id_file_path text
    constraint tenants_id_file_path_check
    check (id_file_path ~ '^[0-9a-f-]{36}/ids/[0-9a-f-]{36}\.(jpg|png|webp|pdf)$'),
  notes text not null default '' constraint tenants_notes_length check (char_length(notes) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid,
  constraint tenants_profile_unique unique (profile_id),
  constraint tenants_id_file_owner check (id_file_path is null or left(id_file_path, 36) = profile_id::text)
);

drop trigger if exists tenants_stamp on rentals.tenants;
create trigger tenants_stamp
  before insert on rentals.tenants
  for each row execute function rentals.stamp_insert();

drop trigger if exists tenants_touch on rentals.tenants;
create trigger tenants_touch
  before update on rentals.tenants
  for each row execute function rentals.touch_actor();

-- The signed-in person's tenant row, if they have one. For policies.
create or replace function rentals.my_tenant_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select t.id from rentals.tenants t where t.profile_id = (select auth.uid())
$$;

revoke all on function rentals.my_tenant_id() from public, anon;
grant execute on function rentals.my_tenant_id() to authenticated, app_rentals;

-- ---------------------------------------------------------------------------
-- leases: the rest of the table started in 0009.
--
-- The new columns are nullable so that the status rules of 0009 keep working
-- unchanged; rentals.activate_lease() refuses a lease whose terms are not
-- complete, and it is the only way a person makes a lease active.
-- ---------------------------------------------------------------------------

alter table rentals.leases add column if not exists tenant_id uuid;
alter table rentals.leases add column if not exists application_id uuid;
alter table rentals.leases add column if not exists reservation_id uuid;
alter table rentals.leases add column if not exists start_date date;
alter table rentals.leases add column if not exists end_date date;
alter table rentals.leases add column if not exists monthly_rent_centavos bigint;
alter table rentals.leases add column if not exists due_day integer;
alter table rentals.leases add column if not exists deposit_centavos bigint;
alter table rentals.leases add column if not exists advance_centavos bigint;
alter table rentals.leases add column if not exists contract_path text;
alter table rentals.leases add column if not exists notice_date date;
alter table rentals.leases add column if not exists activated_at timestamptz;
alter table rentals.leases add column if not exists activated_by uuid;
alter table rentals.leases add column if not exists ended_at timestamptz;
alter table rentals.leases add column if not exists ended_by uuid;
alter table rentals.leases add column if not exists end_reason text not null default '';
alter table rentals.leases add column if not exists created_by uuid;
alter table rentals.leases add column if not exists updated_by uuid;

alter table rentals.leases drop constraint if exists leases_tenant_fk;
alter table rentals.leases add constraint leases_tenant_fk
  foreign key (tenant_id) references rentals.tenants (id) on delete restrict;

alter table rentals.leases drop constraint if exists leases_application_fk;
alter table rentals.leases add constraint leases_application_fk
  foreign key (application_id) references rentals.applications (id) on delete restrict;

alter table rentals.leases drop constraint if exists leases_reservation_fk;
alter table rentals.leases add constraint leases_reservation_fk
  foreign key (reservation_id) references rentals.reservations (id) on delete restrict;

alter table rentals.leases drop constraint if exists leases_terms_check;
alter table rentals.leases add constraint leases_terms_check check (
  (end_date is null or start_date is null or end_date >= start_date)
  and (monthly_rent_centavos is null or monthly_rent_centavos >= 0)
  and (due_day is null or due_day between 1 and 31)
  and (deposit_centavos is null or deposit_centavos >= 0)
  and (advance_centavos is null or advance_centavos >= 0)
  and char_length(end_reason) <= 1000
);

alter table rentals.leases drop constraint if exists leases_contract_path_check;
alter table rentals.leases add constraint leases_contract_path_check
  check (contract_path ~ '^[0-9a-f-]{36}/contracts/[0-9a-f-]{36}\.(jpg|png|webp|pdf)$');

create index if not exists leases_tenant_idx on rentals.leases (tenant_id);
create index if not exists leases_application_idx on rentals.leases (application_id);
create index if not exists leases_end_date_idx on rentals.leases (end_date) where status = 'active';
-- Rule 13: one draft or active lease per application.
create unique index if not exists leases_one_per_application on rentals.leases (application_id)
  where status in ('draft', 'active');

drop trigger if exists leases_touch on rentals.leases;
create trigger leases_touch
  before update on rentals.leases
  for each row execute function rentals.touch_actor();

-- Rule 17: after activation, rent, dates and the tenant do not change in
-- place. (The unit or bed never changes: rentable_guard of 0009.) The end
-- date and the notice date move only inside the rules that own them
-- (notice, an approved request), which mark the transaction first.
create or replace function rentals.leases_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rule boolean := coalesce(current_setting('rentals.lease_rule', true), '') = 'on';
begin
  if new.status is distinct from old.status and not (
    (old.status = 'draft' and new.status in ('active', 'cancelled'))
    or (old.status = 'active' and new.status = 'ended')
  ) then
    raise exception 'A lease goes from draft to active or cancelled, and from active to ended.' using errcode = 'P0001';
  end if;
  if old.status <> 'draft' then
    if new.tenant_id is distinct from old.tenant_id
       or new.start_date is distinct from old.start_date
       or new.monthly_rent_centavos is distinct from old.monthly_rent_centavos
       or new.due_day is distinct from old.due_day
       or new.deposit_centavos is distinct from old.deposit_centavos
       or new.advance_centavos is distinct from old.advance_centavos then
      raise exception 'After activation a lease''s rent, dates and tenant do not change. Use a lease request or make a new lease.'
        using errcode = 'P0001';
    end if;
    if (new.end_date is distinct from old.end_date or new.notice_date is distinct from old.notice_date) and not v_rule then
      raise exception 'After activation a lease''s end date changes only through notice to vacate or an approved request.'
        using errcode = 'P0001';
    end if;
  end if;
  return new;
end
$$;

revoke all on function rentals.leases_guard() from public, anon, authenticated;

drop trigger if exists leases_guard on rentals.leases;
create trigger leases_guard
  before update on rentals.leases
  for each row execute function rentals.leases_guard();

-- ---------------------------------------------------------------------------
-- charges: what a tenant owes on a lease. Money is in centavos.
-- ---------------------------------------------------------------------------

create table if not exists rentals.charges (
  id uuid primary key default gen_random_uuid(),
  lease_id uuid not null references rentals.leases (id) on delete restrict,
  type text not null
    constraint charges_type_check check (type in ('rent', 'deposit', 'advance', 'utility', 'late_fee', 'damage', 'other')),
  period_start date,
  period_end date,
  amount_centavos bigint not null constraint charges_amount_check check (amount_centavos > 0),
  due_date date not null,
  status text not null default 'unpaid'
    constraint charges_status_check check (status in ('unpaid', 'partial', 'paid', 'void')),
  description text not null default '' constraint charges_description_length check (char_length(description) <= 300),
  -- What made this charge, when it was not the lease itself (a request, a meter reading, a checklist).
  source_table text,
  source_id uuid,
  voided_at timestamptz,
  voided_by uuid,
  void_reason text not null default '' constraint charges_void_reason_length check (char_length(void_reason) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  constraint charges_period_check check (
    (period_start is null and period_end is null) or (period_start is not null and period_end >= period_start)
  ),
  constraint charges_rent_has_period check (type <> 'rent' or period_start is not null),
  constraint charges_source_check check ((source_table is null) = (source_id is null))
);

-- Rule 15: one rent charge per period of a lease, and one deposit and one advance.
create unique index if not exists charges_one_rent_per_period on rentals.charges (lease_id, period_start)
  where type = 'rent' and status <> 'void';
create unique index if not exists charges_one_deposit_advance on rentals.charges (lease_id, type)
  where type in ('deposit', 'advance') and status <> 'void';
create index if not exists charges_lease_idx on rentals.charges (lease_id, due_date);
create index if not exists charges_due_idx on rentals.charges (due_date) where status in ('unpaid', 'partial');

drop trigger if exists charges_touch on rentals.charges;
create trigger charges_touch
  before update on rentals.charges
  for each row execute function rentals.touch();

-- Rule 16: what a charge is for and how much never changes, and its status
-- is set only by a rule (voiding here; payments from build step 10), which
-- marks the transaction first.
create or replace function rentals.charges_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(new.created_by, (select auth.uid()));
    if new.status <> 'unpaid' then
      raise exception 'A new charge starts unpaid.' using errcode = 'P0001';
    end if;
    return new;
  end if;
  if new.lease_id <> old.lease_id or new.type <> old.type
     or new.period_start is distinct from old.period_start or new.period_end is distinct from old.period_end
     or new.amount_centavos <> old.amount_centavos or new.due_date <> old.due_date
     or new.source_table is distinct from old.source_table or new.source_id is distinct from old.source_id then
    raise exception 'A charge is not edited. Void it and make a new one.' using errcode = 'P0001';
  end if;
  if old.status = 'void' and new.status <> 'void' then
    raise exception 'A void charge stays void.' using errcode = 'P0001';
  end if;
  if new.status <> old.status and coalesce(current_setting('rentals.charge_rule', true), '') <> 'on' then
    raise exception 'A charge''s status is never set by hand: it follows its payments.' using errcode = 'P0001';
  end if;
  return new;
end
$$;

revoke all on function rentals.charges_guard() from public, anon, authenticated;

drop trigger if exists charges_guard on rentals.charges;
create trigger charges_guard
  before insert or update on rentals.charges
  for each row execute function rentals.charges_guard();

drop trigger if exists charges_no_delete on rentals.charges;
create trigger charges_no_delete
  before delete on rentals.charges
  for each row execute function rentals.refuse_change();

drop trigger if exists charges_no_truncate on rentals.charges;
create trigger charges_no_truncate
  before truncate on rentals.charges
  for each statement execute function rentals.refuse_change();

-- ---------------------------------------------------------------------------
-- Rule 15: the rent schedule of a lease term.
--
-- One row per calendar month the term touches. A whole month is the monthly
-- rent. A first or last part month is rent / days in that month × days
-- occupied, rounded to the centavo. Due on the due day of that month, kept
-- inside the period: a first part month that starts after the due day is
-- due on its first day, and a last part month that ends before it is due on
-- its last day. A due day past the end of a short month means its last day.
-- ---------------------------------------------------------------------------

create or replace function rentals.rent_schedule(p_start date, p_end date, p_rent_centavos bigint, p_due_day integer)
returns table (period_start date, period_end date, amount_centavos bigint, due_date date)
language sql
immutable
set search_path = ''
as $$
  select
    x.ps,
    x.pe,
    case
      when x.ps = x.month_start and x.pe = x.month_end then p_rent_centavos
      else round(p_rent_centavos::numeric * (x.pe - x.ps + 1) / (x.month_end - x.month_start + 1))::bigint
    end,
    greatest(x.ps, least(x.pe, least(x.month_start + (p_due_day - 1), x.month_end)))
  from (
    select
      m::date as month_start,
      (m + interval '1 month' - interval '1 day')::date as month_end,
      greatest(m::date, p_start) as ps,
      least((m + interval '1 month' - interval '1 day')::date, p_end) as pe
    from generate_series(date_trunc('month', p_start::timestamp), date_trunc('month', p_end::timestamp), interval '1 month') as m
  ) x
  where p_start is not null and p_end is not null and p_end >= p_start and p_rent_centavos > 0 and p_due_day between 1 and 31
  order by x.ps
$$;

revoke all on function rentals.rent_schedule(date, date, bigint, integer) from public, anon;
grant execute on function rentals.rent_schedule(date, date, bigint, integer) to authenticated, app_rentals;

-- Voids one charge. Internal.
create or replace function rentals.charge_void(p_charge_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform set_config('rentals.charge_rule', 'on', true);
  update rentals.charges c
  set status = 'void', voided_at = now(), voided_by = (select auth.uid()), void_reason = left(coalesce(p_reason, ''), 300)
  where c.id = p_charge_id and c.status = 'unpaid';
  perform set_config('rentals.charge_rule', '', true);
end
$$;

revoke all on function rentals.charge_void(uuid, text) from public, anon, authenticated;

-- Makes an active lease's rent charges match its term (rules 15, 18, 52).
--   * An unpaid rent charge that no longer fits the term is voided: a period
--     after the end date, or a month that is now shorter or longer.
--   * A period with no charge gets one. Where part of a month is already
--     covered by a charge that has payments, only the rest is charged.
-- Running it again changes nothing. Returns how many charges were added.
create or replace function rentals.lease_sync_rent_charges(p_lease_id uuid, p_reason text default 'The lease dates changed')
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lease rentals.leases%rowtype;
  v_charge record;
  v_slot record;
  v_covered date;
  v_from date;
  v_month_end date;
  v_added integer := 0;
begin
  select * into v_lease from rentals.leases l where l.id = p_lease_id for update;
  if not found or v_lease.status <> 'active' or v_lease.start_date is null or v_lease.end_date is null
     or coalesce(v_lease.monthly_rent_centavos, 0) <= 0 or v_lease.due_day is null then
    return 0;
  end if;

  for v_charge in
    select c.id, c.period_start, c.period_end from rentals.charges c
    where c.lease_id = p_lease_id and c.type = 'rent' and c.status = 'unpaid'
    order by c.period_start
  loop
    select s.period_start, s.period_end into v_slot
    from rentals.rent_schedule(v_lease.start_date, v_lease.end_date, v_lease.monthly_rent_centavos, v_lease.due_day) s
    where v_charge.period_start between s.period_start and s.period_end;
    if not found
       or v_charge.period_end <> v_slot.period_end
       or (v_charge.period_start <> v_slot.period_start and not exists (
            select 1 from rentals.charges k
            where k.lease_id = p_lease_id and k.type = 'rent' and k.status in ('partial', 'paid')
              and k.period_end = v_charge.period_start - 1 and k.period_start >= v_slot.period_start
          )) then
      perform rentals.charge_void(v_charge.id, p_reason);
    end if;
  end loop;

  for v_slot in
    select s.period_start, s.period_end, s.amount_centavos, s.due_date
    from rentals.rent_schedule(v_lease.start_date, v_lease.end_date, v_lease.monthly_rent_centavos, v_lease.due_day) s
  loop
    select max(c.period_end) into v_covered from rentals.charges c
    where c.lease_id = p_lease_id and c.type = 'rent' and c.status <> 'void'
      and c.period_start between v_slot.period_start and v_slot.period_end;
    if v_covered is null then
      insert into rentals.charges (lease_id, type, period_start, period_end, amount_centavos, due_date, description)
      values (p_lease_id, 'rent', v_slot.period_start, v_slot.period_end, v_slot.amount_centavos, v_slot.due_date, 'Rent');
      v_added := v_added + 1;
    elsif v_covered < v_slot.period_end then
      v_from := v_covered + 1;
      v_month_end := (date_trunc('month', v_from::timestamp) + interval '1 month' - interval '1 day')::date;
      insert into rentals.charges (lease_id, type, period_start, period_end, amount_centavos, due_date, description)
      values (
        p_lease_id, 'rent', v_from, v_slot.period_end,
        greatest(1, round(v_lease.monthly_rent_centavos::numeric * (v_slot.period_end - v_from + 1)
                          / (v_month_end - date_trunc('month', v_from::timestamp)::date + 1))::bigint),
        greatest(v_from, v_slot.due_date), 'Rent'
      );
      v_added := v_added + 1;
    end if;
  end loop;
  return v_added;
end
$$;

revoke all on function rentals.lease_sync_rent_charges(uuid, text) from public, anon, authenticated;

-- Scheduled job 4 (SPEC §8.3): create rent charges that are missing for
-- active leases. Safe to run twice. Returns how many were added.
create or replace function rentals.create_missing_rent_charges()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_added integer := 0;
begin
  for v_id in select l.id from rentals.leases l where l.status = 'active' order by l.id loop
    v_added := v_added + rentals.lease_sync_rent_charges(v_id, 'The lease dates changed');
  end loop;
  return v_added;
end
$$;

revoke all on function rentals.create_missing_rent_charges() from public, anon, authenticated;
grant execute on function rentals.create_missing_rent_charges() to app_rentals;

-- ---------------------------------------------------------------------------
-- Rule 13: the tenant row and the draft lease of an approved application.
-- Internal: called by approve_application().
-- ---------------------------------------------------------------------------

create or replace function rentals.draft_lease_from_application(p_application_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_app rentals.applications%rowtype;
  v_tenant uuid;
  v_lease uuid;
  v_rent bigint;
  v_deposit_months integer;
  v_advance_months integer;
  v_end date;
begin
  select * into v_app from rentals.applications a where a.id = p_application_id;
  if not found then
    raise exception 'That application could not be found.' using errcode = 'P0002';
  end if;

  select t.id into v_tenant from rentals.tenants t where t.profile_id = v_app.applicant_id;
  if v_tenant is null then
    insert into rentals.tenants (profile_id, legal_name, mobile, id_file_path)
    select p.id, left(p.full_name, 200), left(p.mobile, 40), v_app.id_file_path
    from rentals.profiles p where p.id = v_app.applicant_id
    returning id into v_tenant;
  elsif v_app.id_file_path is not null then
    update rentals.tenants t set id_file_path = v_app.id_file_path where t.id = v_tenant and t.id_file_path is null;
  end if;

  select l.id into v_lease from rentals.leases l
  where l.application_id = p_application_id and l.status in ('draft', 'active');
  if v_lease is not null then
    return v_lease;
  end if;

  if v_app.unit_id is not null then
    select u.monthly_rent_centavos, u.deposit_months, u.advance_months into v_rent, v_deposit_months, v_advance_months
    from rentals.units u where u.id = v_app.unit_id;
  else
    select b.monthly_rent_centavos, b.deposit_months, b.advance_months into v_rent, v_deposit_months, v_advance_months
    from rentals.beds b where b.id = v_app.bed_id;
  end if;
  v_rent := coalesce(v_rent, 0);
  -- With no length of stay given, the draft is for twelve months; staff set the real dates before activating.
  v_end := (v_app.desired_move_in + make_interval(months => coalesce(v_app.stay_months, 12)) - interval '1 day')::date;

  insert into rentals.leases (
    unit_id, bed_id, status, tenant_id, application_id, start_date, end_date,
    monthly_rent_centavos, due_day, deposit_centavos, advance_centavos, created_by
  )
  values (
    v_app.unit_id, v_app.bed_id, 'draft', v_tenant, p_application_id, v_app.desired_move_in, v_end,
    v_rent, extract(day from v_app.desired_move_in)::integer,
    v_rent * coalesce(v_deposit_months, 0), v_rent * coalesce(v_advance_months, 0), (select auth.uid())
  )
  returning id into v_lease;
  return v_lease;
end
$$;

revoke all on function rentals.draft_lease_from_application(uuid) from public, anon, authenticated;

-- Replaces the function of 0012: approving now also makes the tenant and the draft lease.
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
  perform rentals.draft_lease_from_application(p_application_id);
end
$$;

revoke all on function rentals.approve_application(uuid, text) from public, anon;
grant execute on function rentals.approve_application(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Draft leases: staff set the terms, then activate or cancel.
-- ---------------------------------------------------------------------------

create or replace function rentals.save_lease_terms(
  p_lease_id uuid,
  p_start_date date,
  p_end_date date,
  p_monthly_rent_centavos bigint,
  p_due_day integer,
  p_deposit_centavos bigint,
  p_advance_centavos bigint
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select rentals.is_staff()) then
    raise exception 'Only office staff can change a lease.' using errcode = '42501';
  end if;
  if p_start_date is null or p_end_date is null or p_end_date < p_start_date then
    raise exception 'Enter a start date and an end date on or after it.' using errcode = 'P0001';
  end if;
  if p_end_date > p_start_date + 3660 then
    raise exception 'A lease lasts ten years at most.' using errcode = 'P0001';
  end if;
  if p_monthly_rent_centavos is null or p_monthly_rent_centavos <= 0 then
    raise exception 'Enter the monthly rent.' using errcode = 'P0001';
  end if;
  if p_due_day is null or p_due_day not between 1 and 31 then
    raise exception 'Enter the day of the month rent is due, from 1 to 31.' using errcode = 'P0001';
  end if;
  if p_deposit_centavos is null or p_deposit_centavos < 0 or p_advance_centavos is null or p_advance_centavos < 0 then
    raise exception 'Enter the deposit and the advance. Use 0 for none.' using errcode = 'P0001';
  end if;
  update rentals.leases l
  set start_date = p_start_date, end_date = p_end_date, monthly_rent_centavos = p_monthly_rent_centavos,
      due_day = p_due_day, deposit_centavos = p_deposit_centavos, advance_centavos = p_advance_centavos
  where l.id = p_lease_id and l.status = 'draft';
  if not found then
    if exists (select 1 from rentals.leases l where l.id = p_lease_id) then
      raise exception 'After activation a lease''s rent, dates and tenant do not change. Use a lease request or make a new lease.'
        using errcode = 'P0001';
    end if;
    raise exception 'That lease could not be found.' using errcode = 'P0002';
  end if;
end
$$;

revoke all on function rentals.save_lease_terms(uuid, date, date, bigint, integer, bigint, bigint) from public, anon;
grant execute on function rentals.save_lease_terms(uuid, date, date, bigint, integer, bigint, bigint) to authenticated;

-- The signed contract: a file in the tenant's folder of the private bucket.
create or replace function rentals.set_lease_contract(p_lease_id uuid, p_path text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
begin
  if (select auth.uid()) is null or not (select rentals.is_staff()) then
    raise exception 'Only office staff can attach a contract.' using errcode = '42501';
  end if;
  select t.profile_id into v_owner
  from rentals.leases l join rentals.tenants t on t.id = l.tenant_id
  where l.id = p_lease_id and l.status in ('draft', 'active');
  if not found then
    raise exception 'A contract is attached only to a draft or active lease.' using errcode = 'P0001';
  end if;
  if p_path is null or p_path !~ '^[0-9a-f-]{36}/contracts/[0-9a-f-]{36}\.(jpg|png|webp|pdf)$' or left(p_path, 36) <> v_owner::text then
    raise exception 'The contract file could not be attached. Upload it again.' using errcode = 'P0001';
  end if;
  update rentals.leases l set contract_path = p_path where l.id = p_lease_id;
end
$$;

revoke all on function rentals.set_lease_contract(uuid, text) from public, anon;
grant execute on function rentals.set_lease_contract(uuid, text) to authenticated;

create or replace function rentals.save_tenant(
  p_tenant_id uuid,
  p_legal_name text,
  p_mobile text,
  p_emergency_contact text,
  p_notes text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select rentals.is_staff()) then
    raise exception 'Only office staff can change a tenant''s record.' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_legal_name, ''))) = 0 then
    raise exception 'Enter the tenant''s legal name.' using errcode = 'P0001';
  end if;
  if char_length(p_legal_name) > 200 or char_length(coalesce(p_mobile, '')) > 40
     or char_length(coalesce(p_emergency_contact, '')) > 300 or char_length(coalesce(p_notes, '')) > 2000 then
    raise exception 'One of the fields is too long.' using errcode = 'P0001';
  end if;
  update rentals.tenants t
  set legal_name = btrim(p_legal_name), mobile = btrim(coalesce(p_mobile, '')),
      emergency_contact = btrim(coalesce(p_emergency_contact, '')), notes = btrim(coalesce(p_notes, ''))
  where t.id = p_tenant_id;
  if not found then
    raise exception 'That tenant could not be found.' using errcode = 'P0002';
  end if;
end
$$;

revoke all on function rentals.save_tenant(uuid, text, text, text, text) from public, anon;
grant execute on function rentals.save_tenant(uuid, text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Rule 14: activating a lease, in one transaction.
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
  v_inquiry uuid;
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
    update rentals.reservations r set status = 'converted', closed_at = now(), closed_by = (select auth.uid())
    where r.id = v_hold.id;
    update rentals.leases l set reservation_id = v_hold.id where l.id = p_lease_id;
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

create or replace function rentals.cancel_lease(p_lease_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if (select auth.uid()) is null or not (select rentals.is_staff()) then
    raise exception 'Only office staff can cancel a lease.' using errcode = '42501';
  end if;
  if char_length(v_reason) < 3 or char_length(v_reason) > 1000 then
    raise exception 'Give a reason, up to 1,000 characters.' using errcode = 'P0001';
  end if;
  update rentals.leases l set status = 'cancelled', end_reason = v_reason, ended_at = now(), ended_by = (select auth.uid())
  where l.id = p_lease_id and l.status = 'draft';
  if not found then
    raise exception 'Only a draft lease can be cancelled. An active lease is ended.' using errcode = 'P0001';
  end if;
end
$$;

revoke all on function rentals.cancel_lease(uuid, text) from public, anon;
grant execute on function rentals.cancel_lease(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Rule 18: a new end date for an active lease. Internal; the callers check
-- who is asking and whether the date is allowed.
--   * sets the end date (and the notice date, when notice is given);
--   * with notice on record, the unit or bed is `notice`, free from the day
--     after the end date;
--   * rent charges follow the new term: periods after the end date are
--     voided, the last month is charged by the day, missing months are added.
-- ---------------------------------------------------------------------------

create or replace function rentals.lease_set_end_date(p_lease_id uuid, p_end_date date, p_notice_date date, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lease rentals.leases%rowtype;
begin
  select * into v_lease from rentals.leases l where l.id = p_lease_id for update;
  perform set_config('rentals.lease_rule', 'on', true);
  update rentals.leases l
  set end_date = p_end_date, notice_date = coalesce(p_notice_date, l.notice_date)
  where l.id = p_lease_id;
  perform set_config('rentals.lease_rule', '', true);

  if coalesce(p_notice_date, v_lease.notice_date) is not null then
    perform rentals.status_locked(v_lease.unit_id, v_lease.bed_id);
    perform rentals.status_apply(v_lease.unit_id, v_lease.bed_id, 'notice', 'lease', p_reason, p_end_date + 1);
  end if;
  perform rentals.lease_sync_rent_charges(p_lease_id, p_reason);
end
$$;

revoke all on function rentals.lease_set_end_date(uuid, date, date, text) from public, anon, authenticated;

create or replace function rentals.record_notice(p_lease_id uuid, p_notice_date date, p_end_date date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lease rentals.leases%rowtype;
  v_today date := rentals.manila_today();
  v_notice date := coalesce(p_notice_date, rentals.manila_today());
begin
  if (select auth.uid()) is null or not (select rentals.is_staff()) then
    raise exception 'Only office staff can record notice to vacate.' using errcode = '42501';
  end if;
  select * into v_lease from rentals.leases l where l.id = p_lease_id for update;
  if not found then
    raise exception 'That lease could not be found.' using errcode = 'P0002';
  end if;
  if v_lease.status <> 'active' then
    raise exception 'Notice is recorded only on an active lease.' using errcode = 'P0001';
  end if;
  if v_notice > v_today then
    raise exception 'The notice date cannot be in the future.' using errcode = 'P0001';
  end if;
  if p_end_date is null or p_end_date < v_notice or p_end_date < v_lease.start_date then
    raise exception 'The last day must be on or after the notice date and the start of the lease.' using errcode = 'P0001';
  end if;
  if p_end_date > v_lease.end_date then
    raise exception 'The last day cannot be after the lease''s end date. A longer stay is an extension request.' using errcode = 'P0001';
  end if;
  perform rentals.lease_set_end_date(p_lease_id, p_end_date, v_notice, 'Notice to vacate');
  perform rentals.audit_write(
    'lease.notice', 'leases', p_lease_id::text,
    jsonb_build_object('end_date', v_lease.end_date, 'notice_date', v_lease.notice_date),
    jsonb_build_object('end_date', p_end_date, 'notice_date', v_notice)
  );
end
$$;

revoke all on function rentals.record_notice(uuid, date, date) from public, anon;
grant execute on function rentals.record_notice(uuid, date, date) to authenticated;

-- ---------------------------------------------------------------------------
-- Rule 19: ending a lease. Voids all future unpaid charges; the trigger of
-- 0009 returns the unit or bed to `available`.
--
-- The move-out checklist that must be completed first arrives with build
-- step 15, and `maintenance` for a blocking ticket with step 16. Until then
-- a lease is ended on or after its last day; to end it sooner, record
-- notice with the earlier last day first.
-- ---------------------------------------------------------------------------

create or replace function rentals.end_lease(p_lease_id uuid, p_reason text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lease rentals.leases%rowtype;
  v_today date := rentals.manila_today();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_charge uuid;
begin
  if (select auth.uid()) is null or not (select rentals.is_staff()) then
    raise exception 'Only office staff can end a lease.' using errcode = '42501';
  end if;
  if char_length(v_reason) > 1000 then
    raise exception 'Keep the note to 1,000 characters or fewer.' using errcode = 'P0001';
  end if;
  select * into v_lease from rentals.leases l where l.id = p_lease_id for update;
  if not found then
    raise exception 'That lease could not be found.' using errcode = 'P0002';
  end if;
  if v_lease.status <> 'active' then
    raise exception 'Only an active lease can be ended.' using errcode = 'P0001';
  end if;
  if v_lease.end_date is null or v_lease.end_date > v_today then
    raise exception 'This lease has not reached its last day. To end it sooner, record notice with the earlier last day first.'
      using errcode = 'P0001';
  end if;

  for v_charge in
    select c.id from rentals.charges c
    where c.lease_id = p_lease_id and c.status = 'unpaid' and coalesce(c.period_start, c.due_date) > v_today
  loop
    perform rentals.charge_void(v_charge, 'The lease ended');
  end loop;

  update rentals.leases l set status = 'ended', end_reason = v_reason, ended_at = now(), ended_by = (select auth.uid())
  where l.id = p_lease_id;
  perform rentals.audit_write(
    'lease.ended', 'leases', p_lease_id::text, null, jsonb_build_object('end_date', v_lease.end_date, 'reason', v_reason)
  );
end
$$;

revoke all on function rentals.end_lease(uuid, text) from public, anon;
grant execute on function rentals.end_lease(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Rule 52: lease requests.
-- ---------------------------------------------------------------------------

create table if not exists rentals.lease_requests (
  id uuid primary key default gen_random_uuid(),
  lease_id uuid not null references rentals.leases (id) on delete restrict,
  type text not null constraint lease_requests_type_check check (type in ('extension', 'early_move_out')),
  requested_date date not null,
  reason text not null default '' constraint lease_requests_reason_length check (char_length(reason) <= 1000),
  status text not null default 'pending'
    constraint lease_requests_status_check check (status in ('pending', 'approved', 'declined')),
  decision_note text not null default ''
    constraint lease_requests_decision_note_length check (char_length(decision_note) <= 1000),
  decided_by uuid,
  decided_at timestamptz,
  -- The fee from settings at the moment of approval; 0 when none was charged.
  fee_centavos bigint not null default 0 constraint lease_requests_fee_check check (fee_centavos >= 0),
  requested_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint lease_requests_decline_needs_reason check (status <> 'declined' or char_length(btrim(decision_note)) >= 3)
);

create unique index if not exists lease_requests_one_pending on rentals.lease_requests (lease_id, type)
  where status = 'pending';
create index if not exists lease_requests_lease_idx on rentals.lease_requests (lease_id, created_at desc);
create index if not exists lease_requests_status_idx on rentals.lease_requests (status, created_at);

drop trigger if exists lease_requests_touch on rentals.lease_requests;
create trigger lease_requests_touch
  before update on rentals.lease_requests
  for each row execute function rentals.touch();

-- The tenant of the lease asks; office staff may enter a request the tenant
-- made in person. A tenant asking to move out early gives at least the
-- notice period of settings.
create or replace function rentals.request_lease_change(p_lease_id uuid, p_type text, p_date date, p_reason text default '')
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_staff boolean := coalesce((select rentals.is_staff()), false);
  v_lease rentals.leases%rowtype;
  v_today date := rentals.manila_today();
  v_notice_days integer := rentals.setting_number('notice_period_days', 30)::integer;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  select * into v_lease from rentals.leases l where l.id = p_lease_id for update;
  if not found or not (v_staff or coalesce(v_lease.tenant_id = (select rentals.my_tenant_id()), false)) then
    raise exception 'That lease could not be found.' using errcode = 'P0002';
  end if;
  if v_lease.status <> 'active' then
    raise exception 'A request is made only on an active lease.' using errcode = 'P0001';
  end if;
  if p_type is null or p_type not in ('extension', 'early_move_out') then
    raise exception 'Choose an extension or an early move-out.' using errcode = '22023';
  end if;
  if char_length(v_reason) > 1000 then
    raise exception 'Keep the reason to 1,000 characters or fewer.' using errcode = 'P0001';
  end if;
  if p_date is null then
    raise exception 'Enter the date you are asking for.' using errcode = 'P0001';
  end if;
  if p_type = 'extension' then
    if p_date <= v_lease.end_date then
      raise exception 'Choose a new last day after the current one, %.', to_char(v_lease.end_date, 'FMMonth FMDD, YYYY')
        using errcode = 'P0001';
    end if;
    if p_date > v_lease.end_date + 1830 then
      raise exception 'An extension is for five years at most.' using errcode = 'P0001';
    end if;
  else
    if p_date >= v_lease.end_date then
      raise exception 'Choose a last day before the current one, %.', to_char(v_lease.end_date, 'FMMonth FMDD, YYYY')
        using errcode = 'P0001';
    end if;
    if p_date < v_lease.start_date or p_date < v_today then
      raise exception 'Choose a last day from today on.' using errcode = 'P0001';
    end if;
    if not v_staff and p_date < v_today + v_notice_days then
      raise exception 'An early move-out needs % days of notice. Choose % or later.',
        v_notice_days, to_char(v_today + v_notice_days, 'FMMonth FMDD, YYYY')
        using errcode = 'P0001';
    end if;
  end if;
  if exists (
    select 1 from rentals.lease_requests q where q.lease_id = p_lease_id and q.type = p_type and q.status = 'pending'
  ) then
    raise exception 'A request of this kind is already waiting for an answer.' using errcode = 'P0001';
  end if;
  insert into rentals.lease_requests (lease_id, type, requested_date, reason, requested_by)
  values (p_lease_id, p_type, p_date, v_reason, v_uid)
  returning id into v_id;
  return v_id;
end
$$;

revoke all on function rentals.request_lease_change(uuid, text, date, text) from public, anon;
grant execute on function rentals.request_lease_change(uuid, text, date, text) to authenticated;

create or replace function rentals.decide_lease_request(p_request_id uuid, p_approve boolean, p_note text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request rentals.lease_requests%rowtype;
  v_lease rentals.leases%rowtype;
  v_today date := rentals.manila_today();
  v_note text := btrim(coalesce(p_note, ''));
  v_fee bigint := 0;
begin
  if (select auth.uid()) is null or not (select rentals.is_staff()) then
    raise exception 'Only office staff can decide a lease request.' using errcode = '42501';
  end if;
  if p_approve is null then
    raise exception 'Choose to approve or to decline.' using errcode = '22023';
  end if;
  if char_length(v_note) > 1000 then
    raise exception 'Keep the note to 1,000 characters or fewer.' using errcode = 'P0001';
  end if;
  select * into v_request from rentals.lease_requests q where q.id = p_request_id for update;
  if not found then
    raise exception 'That request could not be found.' using errcode = 'P0002';
  end if;
  if v_request.status <> 'pending' then
    raise exception 'This request was already decided.' using errcode = 'P0001';
  end if;

  if not p_approve then
    if char_length(v_note) < 3 then
      raise exception 'Give a reason for declining. The tenant is told.' using errcode = 'P0001';
    end if;
    update rentals.lease_requests q
    set status = 'declined', decision_note = v_note, decided_by = (select auth.uid()), decided_at = now()
    where q.id = p_request_id;
    return;
  end if;

  select * into v_lease from rentals.leases l where l.id = v_request.lease_id for update;
  if v_lease.status <> 'active' then
    raise exception 'The lease is no longer active, so this request cannot be approved.' using errcode = 'P0001';
  end if;
  if v_request.type = 'extension' then
    if v_request.requested_date <= v_lease.end_date then
      raise exception 'The lease already runs to that date or later. Decline this request.' using errcode = 'P0001';
    end if;
    v_fee := greatest(0, rentals.setting_number('extension_fee_centavos', 0))::bigint;
    perform rentals.lease_set_end_date(v_lease.id, v_request.requested_date, null, 'Lease extended');
  else
    if v_request.requested_date >= v_lease.end_date or v_request.requested_date < v_lease.start_date then
      raise exception 'The lease already ends on or before that date. Decline this request.' using errcode = 'P0001';
    end if;
    v_fee := greatest(0, rentals.setting_number('early_move_out_fee_centavos', 0))::bigint;
    perform rentals.lease_set_end_date(
      v_lease.id, v_request.requested_date, coalesce(v_lease.notice_date, v_today), 'Early move-out approved'
    );
  end if;

  if v_fee > 0 then
    insert into rentals.charges (lease_id, type, amount_centavos, due_date, description, source_table, source_id)
    values (
      v_lease.id, 'other', v_fee, v_today,
      case v_request.type when 'extension' then 'Lease extension fee' else 'Early move-out fee' end,
      'lease_requests', p_request_id
    );
  end if;
  update rentals.lease_requests q
  set status = 'approved', decision_note = v_note, decided_by = (select auth.uid()), decided_at = now(), fee_centavos = v_fee
  where q.id = p_request_id;
  perform rentals.audit_write(
    'lease.request_approved', 'leases', v_lease.id::text,
    jsonb_build_object('end_date', v_lease.end_date),
    jsonb_build_object('end_date', v_request.requested_date, 'type', v_request.type, 'fee_centavos', v_fee)
  );
end
$$;

revoke all on function rentals.decide_lease_request(uuid, boolean, text) from public, anon;
grant execute on function rentals.decide_lease_request(uuid, boolean, text) to authenticated;

-- ---------------------------------------------------------------------------
-- A correction to 0012: end_reservation() compared the caller with the
-- reservation's applicant using `=`, which is neither true nor false for a
-- reservation that has no applicant, so the "not yours" refusal was skipped
-- for such a row. No screen makes a reservation without an applicant, but
-- the check must not depend on that.
-- ---------------------------------------------------------------------------

create or replace function rentals.end_reservation(p_reservation_id uuid, p_status text, p_reason text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_staff boolean := coalesce((select rentals.is_staff()), false);
  v_reason text := btrim(coalesce(p_reason, ''));
  v_row rentals.reservations%rowtype;
  v_own boolean;
begin
  if v_uid is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  select * into v_row from rentals.reservations r where r.id = p_reservation_id for update;
  v_own := found and coalesce(v_row.applicant_id = v_uid, false);
  if not found or not (v_staff or v_own) then
    raise exception 'That reservation could not be found.' using errcode = 'P0002';
  end if;
  if p_status is null or p_status not in ('cancelled', 'declined') then
    raise exception 'A reservation can be cancelled or declined.' using errcode = '22023';
  end if;
  if p_status = 'declined' and not v_staff then
    raise exception 'Only office staff can decline a reservation.' using errcode = '42501';
  end if;
  if v_staff and not v_own and char_length(v_reason) < 3 then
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

-- ---------------------------------------------------------------------------
-- The name of a place (0012), now also for the tenant of a lease on it.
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
      or exists (
        select 1 from rentals.leases l
        where l.tenant_id = (select rentals.my_tenant_id())
          and l.unit_id is not distinct from p_unit_id and l.bed_id is not distinct from p_bed_id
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
-- Row Level Security
--
-- tenants
--   the tenant    : read their own row
--   staff, admin  : read all; change through rentals.save_tenant()
--   caretaker     : nothing (no tenant IDs; SPEC §4)
-- leases, charges, lease_requests
--   the tenant    : read their own
--   staff, admin  : read all
--   caretaker     : nothing (no money screens; SPEC §4)
--   everyone      : writes only through the functions above
-- ---------------------------------------------------------------------------

alter table rentals.tenants enable row level security;

revoke all on rentals.tenants from public, anon, authenticated;
grant select on rentals.tenants to authenticated;
grant select, insert, update on rentals.tenants to app_rentals;

drop policy if exists tenants_select_own on rentals.tenants;
create policy tenants_select_own on rentals.tenants
  for select to authenticated
  using (profile_id = (select auth.uid()));

drop policy if exists tenants_select_office on rentals.tenants;
create policy tenants_select_office on rentals.tenants
  for select to authenticated
  using ((select rentals.is_staff()));

grant select on rentals.leases to authenticated;

drop policy if exists leases_select_own on rentals.leases;
create policy leases_select_own on rentals.leases
  for select to authenticated
  using (tenant_id = (select rentals.my_tenant_id()));

drop policy if exists leases_select_office on rentals.leases;
create policy leases_select_office on rentals.leases
  for select to authenticated
  using ((select rentals.is_staff()));

alter table rentals.charges enable row level security;

revoke all on rentals.charges from public, anon, authenticated;
grant select on rentals.charges to authenticated;
grant select, insert, update on rentals.charges to app_rentals;

drop policy if exists charges_select_office on rentals.charges;
create policy charges_select_office on rentals.charges
  for select to authenticated
  using ((select rentals.is_staff()));

drop policy if exists charges_select_own on rentals.charges;
create policy charges_select_own on rentals.charges
  for select to authenticated
  using (
    exists (
      select 1 from rentals.leases l
      where l.id = charges.lease_id and l.tenant_id = (select rentals.my_tenant_id())
    )
  );

alter table rentals.lease_requests enable row level security;

revoke all on rentals.lease_requests from public, anon, authenticated;
grant select on rentals.lease_requests to authenticated;
grant select, insert, update on rentals.lease_requests to app_rentals;

drop policy if exists lease_requests_select_office on rentals.lease_requests;
create policy lease_requests_select_office on rentals.lease_requests
  for select to authenticated
  using ((select rentals.is_staff()));

drop policy if exists lease_requests_select_own on rentals.lease_requests;
create policy lease_requests_select_own on rentals.lease_requests
  for select to authenticated
  using (
    exists (
      select 1 from rentals.leases l
      where l.id = lease_requests.lease_id and l.tenant_id = (select rentals.my_tenant_id())
    )
  );
