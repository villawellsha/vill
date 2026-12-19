-- Triple R Rentals · build step 10 · offline billing.
--
-- payments, payment_allocations, receipts, ledger_entries, and the rules
-- that tie them to charges:
--
--   rule 16  a charge's status follows its payments, never a hand
--   rule 18  (completed) rent after a new end date is voided even when it
--            was already paid; the money is released and applied again
--   rule 30  offline payments are entered by staff (proofs: build step 11)
--   rule 37  a payment covering several charges is applied oldest due first
--   rule 38  one receipt per confirmed payment, numbered from one sequence
--   rule 39  one late fee per overdue rent charge
--   rule 40  reminders before, on and after the due date (the job's query)
--   rule 41  every movement of money is one append-only ledger row
--
-- How money is kept:
--   * A payment is one amount received from one person. What it pays for is
--     in payment_allocations: one row per payment and charge. A row can be
--     negative: money taken back off a charge when the charge is voided or
--     (build step 12) the payment is refunded. Nothing is ever edited.
--   * charges.paid_centavos and payments.applied_centavos are the sums of
--     those rows, kept by trigger so that no screen adds them up itself.
--   * What a confirmed payment has left over (amount − applied − refunded)
--     is "not yet applied". It arises only when a paid charge is voided, or
--     for a holding fee before its lease starts (build step 13). Staff apply
--     it to another charge or refund it; nothing does that by itself except
--     the lease-date rules below, which follow rule 37.
--
-- Every write goes through a function below; no role writes these tables
-- directly.

-- ---------------------------------------------------------------------------
-- Settings (SPEC §11 items 6 and 9). The same defaults are in lib/settings.
-- ---------------------------------------------------------------------------

insert into rentals.settings (key, value, is_public) values
  ('reminder_days_before',          '3'::jsonb,  false),  -- remind this many days before the due date
  ('reminder_days_after',           '3'::jsonb,  false),  -- and again this many days after it
  ('business_payment_instructions', '""'::jsonb, true)    -- where offline payments are sent; shown to tenants
on conflict (key) do nothing;

-- A text from settings, for rule functions. Not callable by signed-in people.
create or replace function rentals.setting_text(p_key text, p_default text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select case when jsonb_typeof(s.value) = 'string' then s.value #>> '{}' end
     from rentals.settings s where s.key = p_key),
    p_default
  )
$$;

revoke all on function rentals.setting_text(text, text) from public, anon, authenticated;

-- The name of a place, with no question asked. Internal: for receipts and
-- messages written by rules that run with no signed-in person.
create or replace function rentals.place_name(p_unit_id uuid, p_bed_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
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

revoke all on function rentals.place_name(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- charges: how much of each has been paid.
-- ---------------------------------------------------------------------------

alter table rentals.charges add column if not exists paid_centavos bigint not null default 0;

alter table rentals.charges drop constraint if exists charges_paid_check;
alter table rentals.charges add constraint charges_paid_check
  check (paid_centavos >= 0 and paid_centavos <= amount_centavos);

-- Rule 39: at most one late fee for a rent charge, ever (a voided one counts:
-- a fee that was waived is not added again).
create unique index if not exists charges_one_late_fee_per_rent on rentals.charges (source_id)
  where type = 'late_fee' and source_table = 'charges';

-- Replaces the guard of 0013: the amount paid is guarded like the status.
create or replace function rentals.charges_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(new.created_by, (select auth.uid()));
    if new.status <> 'unpaid' or new.paid_centavos <> 0 then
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
  if (new.status <> old.status or new.paid_centavos <> old.paid_centavos)
     and coalesce(current_setting('rentals.charge_rule', true), '') <> 'on' then
    raise exception 'A charge''s status is never set by hand: it follows its payments.' using errcode = 'P0001';
  end if;
  return new;
end
$$;

revoke all on function rentals.charges_guard() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- payments
-- ---------------------------------------------------------------------------

create table if not exists rentals.payments (
  id uuid primary key default gen_random_uuid(),
  -- What it is for: charges of a lease, or the holding fee of a reservation
  -- (build step 13). A holding fee gains its lease when it is credited to rent.
  lease_id uuid references rentals.leases (id) on delete restrict,
  reservation_id uuid references rentals.reservations (id) on delete restrict,
  payer_id uuid references rentals.profiles (id) on delete restrict,
  method text not null constraint payments_method_check check (method in ('gateway', 'cash', 'bank', 'ewallet')),
  amount_centavos bigint not null constraint payments_amount_check check (amount_centavos > 0),
  status text not null default 'pending_review'
    constraint payments_status_check check (status in ('pending_review', 'confirmed', 'rejected')),
  applied_centavos bigint not null default 0,
  refunded_centavos bigint not null default 0,
  -- The charges the payer named, applied first (rule 37 orders them).
  target_charge_ids uuid[] not null default '{}',
  paid_on date,
  reference text not null default '' constraint payments_reference_length check (char_length(reference) <= 100),
  note text not null default '' constraint payments_note_length check (char_length(note) <= 500),
  -- Object name in the private bucket, under the payer's own folder.
  proof_path text
    constraint payments_proof_path_check
    check (proof_path ~ '^[0-9a-f-]{36}/proofs/[0-9a-f-]{36}\.(jpg|png|webp|pdf)$'),
  gateway_payment_id text,
  received_by uuid,
  received_at timestamptz,
  rejected_reason text not null default ''
    constraint payments_rejected_reason_length check (char_length(rejected_reason) <= 1000),
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payments_has_target check (num_nonnulls(lease_id, reservation_id) >= 1),
  constraint payments_proof_owner check (proof_path is null or left(proof_path, 36) = payer_id::text),
  -- Rule 33: rejecting needs a reason.
  constraint payments_reject_needs_reason check (status <> 'rejected' or char_length(btrim(rejected_reason)) >= 3),
  -- Rule 36: never more applied and refunded than was paid.
  constraint payments_sums_check check (
    applied_centavos >= 0 and refunded_centavos >= 0 and applied_centavos + refunded_centavos <= amount_centavos
  )
);

create unique index if not exists payments_gateway_payment_unique on rentals.payments (gateway_payment_id)
  where gateway_payment_id is not null;
create index if not exists payments_lease_idx on rentals.payments (lease_id, created_at desc);
create index if not exists payments_reservation_idx on rentals.payments (reservation_id);
create index if not exists payments_payer_idx on rentals.payments (payer_id, created_at desc);
create index if not exists payments_status_idx on rentals.payments (status, created_at desc);

drop trigger if exists payments_touch on rentals.payments;
create trigger payments_touch
  before update on rentals.payments
  for each row execute function rentals.touch();

-- A payment is not edited: who paid, how and how much never change, and the
-- rest moves only inside a rule, which marks the transaction first.
create or replace function rentals.payments_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('rentals.payment_rule', true), '') <> 'on' then
    raise exception 'A payment is not edited. A mistake is corrected by a refund or a void.' using errcode = 'P0001';
  end if;
  if new.payer_id is distinct from old.payer_id or new.method <> old.method
     or new.amount_centavos <> old.amount_centavos
     or new.reservation_id is distinct from old.reservation_id
     or new.proof_path is distinct from old.proof_path
     or (old.lease_id is not null and new.lease_id is distinct from old.lease_id)
     or (old.gateway_payment_id is not null and new.gateway_payment_id is distinct from old.gateway_payment_id) then
    raise exception 'A payment is not edited. A mistake is corrected by a refund or a void.' using errcode = 'P0001';
  end if;
  if new.status <> old.status and old.status <> 'pending_review' then
    raise exception 'A payment that was confirmed or rejected stays that way.' using errcode = 'P0001';
  end if;
  return new;
end
$$;

revoke all on function rentals.payments_guard() from public, anon, authenticated;

drop trigger if exists payments_guard on rentals.payments;
create trigger payments_guard
  before update on rentals.payments
  for each row execute function rentals.payments_guard();

drop trigger if exists payments_no_delete on rentals.payments;
create trigger payments_no_delete
  before delete on rentals.payments
  for each row execute function rentals.refuse_change();

drop trigger if exists payments_no_truncate on rentals.payments;
create trigger payments_no_truncate
  before truncate on rentals.payments
  for each statement execute function rentals.refuse_change();

-- ---------------------------------------------------------------------------
-- payment_allocations: which charge a payment pays, append-only.
-- ---------------------------------------------------------------------------

create table if not exists rentals.payment_allocations (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references rentals.payments (id) on delete restrict,
  charge_id uuid not null references rentals.charges (id) on delete restrict,
  -- Positive: applied to the charge. Negative: taken back off it.
  amount_centavos bigint not null constraint payment_allocations_amount_check check (amount_centavos <> 0),
  -- The refund that took it back, from build step 12 on.
  refund_id uuid,
  reason text not null default '' constraint payment_allocations_reason_length check (char_length(reason) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()  -- by convention; never changes
);

create index if not exists payment_allocations_payment_idx on rentals.payment_allocations (payment_id);
create index if not exists payment_allocations_charge_idx on rentals.payment_allocations (charge_id);

drop trigger if exists payment_allocations_append_only on rentals.payment_allocations;
create trigger payment_allocations_append_only
  before update or delete on rentals.payment_allocations
  for each row execute function rentals.refuse_change();

drop trigger if exists payment_allocations_no_truncate on rentals.payment_allocations;
create trigger payment_allocations_no_truncate
  before truncate on rentals.payment_allocations
  for each statement execute function rentals.refuse_change();

-- Rule 16: the status of a charge, recomputed from what is applied to it.
-- Nothing paid is `unpaid`, part paid is `partial`, fully paid is `paid`.
-- A void charge stays void.
create or replace function rentals.charge_recompute(p_charge_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_previous text := coalesce(current_setting('rentals.charge_rule', true), '');
  v_paid bigint;
begin
  perform 1 from rentals.charges c where c.id = p_charge_id for update;
  select coalesce(sum(a.amount_centavos), 0) into v_paid
  from rentals.payment_allocations a where a.charge_id = p_charge_id;
  perform set_config('rentals.charge_rule', 'on', true);
  update rentals.charges c
  set paid_centavos = v_paid,
      status = case
        when c.status = 'void' then 'void'
        when v_paid <= 0 then 'unpaid'
        when v_paid < c.amount_centavos then 'partial'
        else 'paid'
      end
  where c.id = p_charge_id;
  perform set_config('rentals.charge_rule', v_previous, true);
end
$$;

revoke all on function rentals.charge_recompute(uuid) from public, anon, authenticated;

-- Every allocation row recomputes its charge and its payment's applied sum.
create or replace function rentals.payment_allocations_after_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_previous text := coalesce(current_setting('rentals.payment_rule', true), '');
begin
  perform rentals.charge_recompute(new.charge_id);
  perform set_config('rentals.payment_rule', 'on', true);
  update rentals.payments p
  set applied_centavos = (
    select coalesce(sum(a.amount_centavos), 0) from rentals.payment_allocations a where a.payment_id = new.payment_id
  )
  where p.id = new.payment_id;
  perform set_config('rentals.payment_rule', v_previous, true);
  return new;
end
$$;

revoke all on function rentals.payment_allocations_after_insert() from public, anon, authenticated;

drop trigger if exists payment_allocations_after_insert on rentals.payment_allocations;
create trigger payment_allocations_after_insert
  after insert on rentals.payment_allocations
  for each row execute function rentals.payment_allocations_after_insert();

-- ---------------------------------------------------------------------------
-- receipts (rule 38): one per confirmed payment, never edited or deleted.
-- The number comes from one database sequence: unique and always rising.
-- ---------------------------------------------------------------------------

create sequence if not exists rentals.receipt_number_seq as bigint start with 1 increment by 1;

create table if not exists rentals.receipts (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references rentals.payments (id) on delete restrict,
  number bigint not null,
  issued_at timestamptz not null default now(),
  issued_to text not null default '',
  issued_to_profile uuid,
  amount_centavos bigint not null,
  method text not null,
  -- What the payment paid for, as it was when the receipt was issued.
  lines jsonb not null default '[]'::jsonb,
  -- The business details of settings, as they were when the receipt was issued.
  business jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),  -- by convention; never changes
  constraint receipts_payment_unique unique (payment_id),
  constraint receipts_number_unique unique (number)
);

drop trigger if exists receipts_append_only on rentals.receipts;
create trigger receipts_append_only
  before update or delete on rentals.receipts
  for each row execute function rentals.refuse_change();

drop trigger if exists receipts_no_truncate on rentals.receipts;
create trigger receipts_no_truncate
  before truncate on rentals.receipts
  for each statement execute function rentals.refuse_change();

-- ---------------------------------------------------------------------------
-- ledger_entries (rule 41): append-only.
--   direction  in   money received
--              out  money paid back
--              none no cash moved (a paid charge was voided; the payment it
--                   released is still held, not yet applied)
-- ---------------------------------------------------------------------------

create table if not exists rentals.ledger_entries (
  id uuid primary key default gen_random_uuid(),
  occurred_at timestamptz not null default now(),
  type text not null
    constraint ledger_entries_type_check
    check (type in ('payment', 'refund', 'deposit_received', 'deposit_deduction', 'deposit_refund', 'void')),
  amount_centavos bigint not null constraint ledger_entries_amount_check check (amount_centavos > 0),
  direction text not null constraint ledger_entries_direction_check check (direction in ('in', 'out', 'none')),
  lease_id uuid references rentals.leases (id) on delete restrict,
  tenant_id uuid references rentals.tenants (id) on delete restrict,
  payment_id uuid references rentals.payments (id) on delete restrict,
  refund_id uuid,                -- build step 12
  deposit_transaction_id uuid,   -- build step 15
  charge_id uuid references rentals.charges (id) on delete restrict,
  note text not null default '' constraint ledger_entries_note_length check (char_length(note) <= 500),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()  -- by convention; never changes
);

create index if not exists ledger_entries_time_idx on rentals.ledger_entries (occurred_at desc);
create index if not exists ledger_entries_lease_idx on rentals.ledger_entries (lease_id, occurred_at desc);
create index if not exists ledger_entries_payment_idx on rentals.ledger_entries (payment_id);

drop trigger if exists ledger_entries_append_only on rentals.ledger_entries;
create trigger ledger_entries_append_only
  before update or delete on rentals.ledger_entries
  for each row execute function rentals.refuse_change();

drop trigger if exists ledger_entries_no_truncate on rentals.ledger_entries;
create trigger ledger_entries_no_truncate
  before truncate on rentals.ledger_entries
  for each statement execute function rentals.refuse_change();

-- ---------------------------------------------------------------------------
-- Rule 37: applying a payment, oldest due date first.
--
-- Charges with the same due date are taken in this order: rent, advance,
-- deposit, utilities, late fee, damage, other; then the one made first.
-- ---------------------------------------------------------------------------

create or replace function rentals.charge_type_rank(p_type text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case p_type
    when 'rent' then 1 when 'advance' then 2 when 'deposit' then 3 when 'utility' then 4
    when 'late_fee' then 5 when 'damage' then 6 else 7
  end
$$;

revoke all on function rentals.charge_type_rank(text) from public, anon, authenticated;

-- What a confirmed payment has that is neither applied nor refunded.
-- Build step 12 replaces this so that a refund on its way is held back too.
create or replace function rentals.payment_unapplied(p_payment_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select p.amount_centavos - p.applied_centavos - p.refunded_centavos
     from rentals.payments p where p.id = p_payment_id and p.status = 'confirmed'),
    0
  )
$$;

revoke all on function rentals.payment_unapplied(uuid) from public, anon, authenticated;

-- Applies what a confirmed payment has left to the open charges of its
-- lease. The charges named in p_first are taken first (in rule-37 order),
-- then, when p_spill is true, every other open charge of the lease.
-- p_only_type limits it to one type of charge. Returns the amount applied.
create or replace function rentals.payment_apply(
  p_payment_id uuid,
  p_first uuid[] default null,
  p_spill boolean default true,
  p_only_type text default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment rentals.payments%rowtype;
  v_first uuid[] := coalesce(p_first, '{}');
  v_left bigint;
  v_take bigint;
  v_applied bigint := 0;
  v_charge record;
begin
  select * into v_payment from rentals.payments p where p.id = p_payment_id for update;
  if not found or v_payment.status <> 'confirmed' or v_payment.lease_id is null then
    return 0;
  end if;
  v_left := rentals.payment_unapplied(p_payment_id);
  for v_charge in
    select c.id, c.amount_centavos - c.paid_centavos as balance
    from rentals.charges c
    where c.lease_id = v_payment.lease_id
      and c.status in ('unpaid', 'partial')
      and (p_only_type is null or c.type = p_only_type)
      and (p_spill or c.id = any (v_first))
    order by (c.id = any (v_first)) desc, c.due_date, rentals.charge_type_rank(c.type), c.created_at, c.id
    for update
  loop
    exit when v_left <= 0;
    v_take := least(v_left, v_charge.balance);
    if v_take > 0 then
      insert into rentals.payment_allocations (payment_id, charge_id, amount_centavos)
      values (p_payment_id, v_charge.id, v_take);
      v_left := v_left - v_take;
      v_applied := v_applied + v_take;
    end if;
  end loop;
  return v_applied;
end
$$;

revoke all on function rentals.payment_apply(uuid, uuid[], boolean, text) from public, anon, authenticated;

-- Rule 38: the receipt of a confirmed payment. Made once; a second call
-- returns the same receipt.
create or replace function rentals.receipt_issue(p_payment_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment rentals.payments%rowtype;
  v_id uuid;
  v_lines jsonb;
  v_applied bigint;
  v_name text;
  v_place text;
begin
  select r.id into v_id from rentals.receipts r where r.payment_id = p_payment_id;
  if v_id is not null then
    return v_id;
  end if;
  select * into v_payment from rentals.payments p where p.id = p_payment_id for update;
  if not found or v_payment.status <> 'confirmed' then
    raise exception 'Only a confirmed payment gets a receipt.' using errcode = 'P0001';
  end if;

  select
    coalesce(jsonb_agg(jsonb_build_object('description', x.description, 'amount_centavos', x.amount)
                       order by x.due_date, x.rank, x.charge_id), '[]'::jsonb),
    coalesce(sum(x.amount), 0)
  into v_lines, v_applied
  from (
    select
      c.id as charge_id, c.due_date, rentals.charge_type_rank(c.type) as rank,
      sum(a.amount_centavos) as amount,
      coalesce(nullif(c.description, ''), initcap(replace(c.type, '_', ' ')))
        || case when c.period_start is not null
             then ': ' || to_char(c.period_start, 'FMMon FMDD, YYYY') || ' to ' || to_char(c.period_end, 'FMMon FMDD, YYYY')
             else '' end as description
    from rentals.payment_allocations a
    join rentals.charges c on c.id = a.charge_id
    where a.payment_id = p_payment_id
    group by c.id
    having sum(a.amount_centavos) > 0
  ) x;

  if v_payment.amount_centavos > v_applied then
    if v_payment.reservation_id is not null and v_payment.lease_id is null then
      select rentals.place_name(r.unit_id, r.bed_id) into v_place
      from rentals.reservations r where r.id = v_payment.reservation_id;
      v_lines := v_lines || jsonb_build_array(jsonb_build_object(
        'description', 'Holding fee' || coalesce(': ' || v_place, ''),
        'amount_centavos', v_payment.amount_centavos - v_applied
      ));
    else
      v_lines := v_lines || jsonb_build_array(jsonb_build_object(
        'description', 'Received, not yet applied to a charge',
        'amount_centavos', v_payment.amount_centavos - v_applied
      ));
    end if;
  end if;

  select coalesce(
    (select nullif(t.legal_name, '') from rentals.leases l join rentals.tenants t on t.id = l.tenant_id where l.id = v_payment.lease_id),
    (select nullif(p.full_name, '') from rentals.profiles p where p.id = v_payment.payer_id),
    ''
  ) into v_name;

  insert into rentals.receipts (payment_id, number, issued_to, issued_to_profile, amount_centavos, method, lines, business)
  values (
    p_payment_id, nextval('rentals.receipt_number_seq'), v_name, v_payment.payer_id,
    v_payment.amount_centavos, v_payment.method, v_lines,
    coalesce(
      (select jsonb_object_agg(s.key, s.value) from rentals.settings s
       where s.key in ('business_name', 'business_address', 'business_contact', 'business_email', 'business_tax_details')),
      '{}'::jsonb
    )
  )
  returning id into v_id;
  return v_id;
end
$$;

revoke all on function rentals.receipt_issue(uuid) from public, anon, authenticated;

-- Confirms a payment that is waiting: applies it (rule 37), issues its
-- receipt (rule 38) and writes the ledger (rule 41). Internal: the callers
-- check who may. A payment already confirmed is left as it is.
create or replace function rentals.payment_confirm(p_payment_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment rentals.payments%rowtype;
  v_previous text := coalesce(current_setting('rentals.payment_rule', true), '');
begin
  select * into v_payment from rentals.payments p where p.id = p_payment_id for update;
  if not found then
    raise exception 'That payment could not be found.' using errcode = 'P0002';
  end if;
  if v_payment.status = 'confirmed' then
    return;
  end if;
  if v_payment.status <> 'pending_review' then
    raise exception 'This payment was rejected. It cannot be confirmed.' using errcode = 'P0001';
  end if;
  perform set_config('rentals.payment_rule', 'on', true);
  update rentals.payments p
  set status = 'confirmed', received_at = coalesce(p.received_at, now())
  where p.id = p_payment_id;
  perform set_config('rentals.payment_rule', v_previous, true);

  perform rentals.payment_apply(p_payment_id, v_payment.target_charge_ids, true, null);
  perform rentals.receipt_issue(p_payment_id);
  insert into rentals.ledger_entries (type, amount_centavos, direction, lease_id, tenant_id, payment_id, note, created_by)
  values (
    'payment', v_payment.amount_centavos, 'in', v_payment.lease_id,
    (select l.tenant_id from rentals.leases l where l.id = v_payment.lease_id),
    p_payment_id,
    case v_payment.method when 'gateway' then 'Paid online' when 'cash' then 'Cash' when 'bank' then 'Bank transfer' else 'E-wallet' end,
    (select auth.uid())
  );
end
$$;

revoke all on function rentals.payment_confirm(uuid) from public, anon, authenticated;

-- What is still owed on a lease: the unpaid part of every open charge.
create or replace function rentals.lease_outstanding(p_lease_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(c.amount_centavos - c.paid_centavos), 0)::bigint
  from rentals.charges c
  where c.lease_id = p_lease_id and c.status in ('unpaid', 'partial')
$$;

revoke all on function rentals.lease_outstanding(uuid) from public, anon, authenticated;

-- Rule 30: office staff enter a payment received in cash, by bank transfer
-- or by e-wallet. It is confirmed at once. The amount cannot be more than
-- what is owed on the lease: the rent of the whole term is already charged
-- (rule 15), so money paid ahead has a charge to go to.
create or replace function rentals.record_payment(
  p_lease_id uuid,
  p_amount_centavos bigint,
  p_method text,
  p_paid_on date default null,
  p_reference text default '',
  p_note text default '',
  p_charge_ids uuid[] default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lease rentals.leases%rowtype;
  v_today date := rentals.manila_today();
  v_paid_on date := coalesce(p_paid_on, rentals.manila_today());
  v_owed bigint;
  v_id uuid;
begin
  if (select auth.uid()) is null or not (select rentals.is_staff()) then
    raise exception 'Only office staff can record a payment.' using errcode = '42501';
  end if;
  select * into v_lease from rentals.leases l where l.id = p_lease_id for update;
  if not found then
    raise exception 'That lease could not be found.' using errcode = 'P0002';
  end if;
  if v_lease.status not in ('active', 'ended') then
    raise exception 'A payment is recorded on an active or ended lease.' using errcode = 'P0001';
  end if;
  if p_method is null or p_method not in ('cash', 'bank', 'ewallet') then
    raise exception 'Choose cash, bank transfer or e-wallet.' using errcode = '22023';
  end if;
  if p_amount_centavos is null or p_amount_centavos <= 0 then
    raise exception 'Enter the amount received.' using errcode = 'P0001';
  end if;
  if v_paid_on > v_today then
    raise exception 'The date received cannot be in the future.' using errcode = 'P0001';
  end if;
  if char_length(coalesce(p_reference, '')) > 100 or char_length(coalesce(p_note, '')) > 500 then
    raise exception 'The reference or the note is too long.' using errcode = 'P0001';
  end if;
  if p_charge_ids is not null and exists (
    select 1 from unnest(p_charge_ids) as wanted(id)
    where not exists (select 1 from rentals.charges c where c.id = wanted.id and c.lease_id = p_lease_id)
  ) then
    raise exception 'One of the charges does not belong to this lease.' using errcode = 'P0001';
  end if;
  v_owed := rentals.lease_outstanding(p_lease_id);
  if v_owed <= 0 then
    raise exception 'Nothing is owed on this lease, so there is nothing to record a payment against.' using errcode = 'P0001';
  end if;
  if p_amount_centavos > v_owed then
    raise exception 'That is more than what is owed on this lease (%). Record up to that amount.',
      '₱' || trim(to_char(v_owed / 100.0, 'FM999,999,999,990.00'))
      using errcode = 'P0001';
  end if;

  insert into rentals.payments (
    lease_id, payer_id, method, amount_centavos, status, target_charge_ids, paid_on, reference, note,
    received_by, created_by
  )
  values (
    p_lease_id, (select t.profile_id from rentals.tenants t where t.id = v_lease.tenant_id), p_method, p_amount_centavos,
    'pending_review', coalesce(p_charge_ids, '{}'), v_paid_on, btrim(coalesce(p_reference, '')), btrim(coalesce(p_note, '')),
    (select auth.uid()), (select auth.uid())
  )
  returning id into v_id;
  perform rentals.payment_confirm(v_id);
  return v_id;
end
$$;

revoke all on function rentals.record_payment(uuid, bigint, text, date, text, text, uuid[]) from public, anon;
grant execute on function rentals.record_payment(uuid, bigint, text, date, text, text, uuid[]) to authenticated;

-- Office staff apply what a payment has left to one open charge of its
-- lease, or, with no charge named, to the open charges oldest due first.
create or replace function rentals.apply_payment_credit(p_payment_id uuid, p_charge_id uuid default null)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment rentals.payments%rowtype;
  v_applied bigint;
begin
  if (select auth.uid()) is null or not (select rentals.is_staff()) then
    raise exception 'Only office staff can apply a payment.' using errcode = '42501';
  end if;
  select * into v_payment from rentals.payments p where p.id = p_payment_id for update;
  if not found then
    raise exception 'That payment could not be found.' using errcode = 'P0002';
  end if;
  if v_payment.status <> 'confirmed' or v_payment.lease_id is null then
    raise exception 'Only a confirmed payment on a lease can be applied to a charge.' using errcode = 'P0001';
  end if;
  if rentals.payment_unapplied(p_payment_id) <= 0 then
    raise exception 'All of this payment is already applied or refunded.' using errcode = 'P0001';
  end if;
  if p_charge_id is not null and not exists (
    select 1 from rentals.charges c
    where c.id = p_charge_id and c.lease_id = v_payment.lease_id and c.status in ('unpaid', 'partial')
  ) then
    raise exception 'Choose a charge of this lease that is still open.' using errcode = 'P0001';
  end if;
  v_applied := rentals.payment_apply(
    p_payment_id, case when p_charge_id is null then null else array[p_charge_id] end, p_charge_id is null, null
  );
  if v_applied = 0 then
    raise exception 'No charge on this lease is open, so there is nothing to apply it to.' using errcode = 'P0001';
  end if;
  perform rentals.audit_write(
    'payment.credit_applied', 'payments', p_payment_id::text, null,
    jsonb_build_object('applied_centavos', v_applied, 'charge_id', p_charge_id)
  );
  return v_applied;
end
$$;

revoke all on function rentals.apply_payment_credit(uuid, uuid) from public, anon;
grant execute on function rentals.apply_payment_credit(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Voiding a charge that has money on it. Internal.
--
-- Every amount applied to it is taken back off (a negative allocation), so
-- the payments it came from have it "not yet applied" again; the charge is
-- voided; one ledger row records it (rule 41). Returns the payments released.
-- ---------------------------------------------------------------------------

create or replace function rentals.charge_void_release(p_charge_id uuid, p_reason text)
returns uuid[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_charge rentals.charges%rowtype;
  v_previous text := coalesce(current_setting('rentals.charge_rule', true), '');
  v_row record;
  v_payments uuid[] := '{}';
  v_total bigint := 0;
begin
  select * into v_charge from rentals.charges c where c.id = p_charge_id for update;
  if not found or v_charge.status = 'void' then
    return v_payments;
  end if;
  for v_row in
    select a.payment_id, sum(a.amount_centavos) as amount
    from rentals.payment_allocations a where a.charge_id = p_charge_id
    group by a.payment_id having sum(a.amount_centavos) > 0
    order by a.payment_id
  loop
    insert into rentals.payment_allocations (payment_id, charge_id, amount_centavos, reason)
    values (v_row.payment_id, p_charge_id, -v_row.amount, 'The charge was voided');
    v_payments := v_payments || v_row.payment_id;
    v_total := v_total + v_row.amount;
  end loop;

  perform set_config('rentals.charge_rule', 'on', true);
  update rentals.charges c
  set status = 'void', voided_at = now(), voided_by = (select auth.uid()), void_reason = left(coalesce(p_reason, ''), 300)
  where c.id = p_charge_id;
  perform set_config('rentals.charge_rule', v_previous, true);

  if v_total > 0 then
    insert into rentals.ledger_entries (type, amount_centavos, direction, lease_id, tenant_id, charge_id, note, created_by)
    values (
      'void', v_total, 'none', v_charge.lease_id,
      (select l.tenant_id from rentals.leases l where l.id = v_charge.lease_id),
      p_charge_id, left('A paid charge was voided: ' || coalesce(p_reason, ''), 500), (select auth.uid())
    );
  end if;
  return v_payments;
end
$$;

revoke all on function rentals.charge_void_release(uuid, text) from public, anon, authenticated;

-- Staff void a charge by hand, with a reason. A charge that has a payment
-- on it needs an admin (SPEC §5.5). Rent is not voided by hand: it follows
-- the lease dates (rules 15 and 18), and the scheduled route would charge
-- the month again.
create or replace function rentals.void_charge(p_charge_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_charge rentals.charges%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if (select auth.uid()) is null or not (select rentals.is_staff()) then
    raise exception 'Only office staff can void a charge.' using errcode = '42501';
  end if;
  if char_length(v_reason) < 3 or char_length(v_reason) > 300 then
    raise exception 'Give a reason, up to 300 characters.' using errcode = 'P0001';
  end if;
  select * into v_charge from rentals.charges c where c.id = p_charge_id for update;
  if not found then
    raise exception 'That charge could not be found.' using errcode = 'P0002';
  end if;
  if v_charge.status = 'void' then
    raise exception 'This charge is already void.' using errcode = 'P0001';
  end if;
  if v_charge.type = 'rent' then
    raise exception 'Rent follows the lease dates. To remove rent, record notice or approve an early move-out.' using errcode = 'P0001';
  end if;
  if v_charge.paid_centavos > 0 then
    if not (select rentals.is_admin()) then
      raise exception 'This charge has a payment on it. Only an admin can void it.' using errcode = '42501';
    end if;
    perform rentals.charge_void_release(p_charge_id, v_reason);
  else
    perform rentals.charge_void(p_charge_id, v_reason);
  end if;
  perform rentals.audit_write(
    'charge.voided', 'charges', p_charge_id::text,
    jsonb_build_object('status', v_charge.status, 'paid_centavos', v_charge.paid_centavos, 'amount_centavos', v_charge.amount_centavos),
    jsonb_build_object('status', 'void', 'reason', v_reason)
  );
end
$$;

revoke all on function rentals.void_charge(uuid, text) from public, anon;
grant execute on function rentals.void_charge(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Rule 18, completed. Replaces the function of 0013.
--
-- A rent charge that no longer fits the term is voided whether or not it was
-- paid: a period after the end date, or a month that now ends sooner. Where
-- it was paid, the money is released and applied again to the lease's open
-- charges, oldest due first (rule 37); what cannot be applied stays on the
-- payment as "not yet applied", for staff to refund.
-- Running it again changes nothing. Returns how many charges were added.
-- ---------------------------------------------------------------------------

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
  v_fits boolean;
  v_covered date;
  v_from date;
  v_month_end date;
  v_added integer := 0;
  v_released uuid[] := '{}';
  v_payment uuid;
begin
  select * into v_lease from rentals.leases l where l.id = p_lease_id for update;
  if not found or v_lease.status <> 'active' or v_lease.start_date is null or v_lease.end_date is null
     or coalesce(v_lease.monthly_rent_centavos, 0) <= 0 or v_lease.due_day is null then
    return 0;
  end if;

  for v_charge in
    select c.id, c.period_start, c.period_end, c.status from rentals.charges c
    where c.lease_id = p_lease_id and c.type = 'rent' and c.status <> 'void'
    order by c.period_start
  loop
    select s.period_start, s.period_end into v_slot
    from rentals.rent_schedule(v_lease.start_date, v_lease.end_date, v_lease.monthly_rent_centavos, v_lease.due_day) s
    where v_charge.period_start between s.period_start and s.period_end;
    v_fits := found;
    if v_charge.status = 'unpaid' then
      if not v_fits
         or v_charge.period_end <> v_slot.period_end
         or (v_charge.period_start <> v_slot.period_start and not exists (
              select 1 from rentals.charges k
              where k.lease_id = p_lease_id and k.type = 'rent' and k.status in ('partial', 'paid')
                and k.period_end = v_charge.period_start - 1 and k.period_start >= v_slot.period_start
            )) then
        perform rentals.charge_void(v_charge.id, p_reason);
      end if;
    elsif not v_fits or v_charge.period_end > v_slot.period_end then
      v_released := v_released || rentals.charge_void_release(v_charge.id, p_reason);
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

  for v_payment in select distinct released.id from unnest(v_released) as released(id) order by 1 loop
    perform rentals.payment_apply(v_payment, null, true, null);
  end loop;
  return v_added;
end
$$;

revoke all on function rentals.lease_sync_rent_charges(uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Rule 39: late fees. Scheduled job 5 (SPEC §8.3).
--
-- A rent charge not fully paid after its due date plus the grace days gets
-- exactly one late fee: a percent of the rent charge, rounded to the
-- centavo, or the fixed amount, as settings say. The fee is due the day it
-- is added. The unique index above is what keeps it to one; running the job
-- again adds nothing. Returns the fees added, so the tenants can be told.
-- ---------------------------------------------------------------------------

create or replace function rentals.add_late_fees(p_today date default null)
returns table (charge_id uuid, lease_id uuid, profile_id uuid, amount_centavos bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := coalesce(p_today, rentals.manila_today());
  v_grace integer := greatest(0, rentals.setting_number('grace_days', 5))::integer;
  v_kind text := rentals.setting_text('late_fee_kind', 'percent');
  v_percent numeric := greatest(0, rentals.setting_number('late_fee_percent', 2));
  v_fixed bigint := greatest(0, rentals.setting_number('late_fee_fixed_centavos', 0))::bigint;
  v_rent record;
  v_fee bigint;
  v_id uuid;
begin
  for v_rent in
    select c.id, c.lease_id, c.amount_centavos as amount, c.period_start, c.period_end, t.profile_id
    from rentals.charges c
    join rentals.leases l on l.id = c.lease_id
    left join rentals.tenants t on t.id = l.tenant_id
    where c.type = 'rent' and c.status in ('unpaid', 'partial')
      and c.due_date + v_grace < v_today
      and not exists (
        select 1 from rentals.charges f
        where f.type = 'late_fee' and f.source_table = 'charges' and f.source_id = c.id
      )
    order by c.due_date, c.id
    for update of c
  loop
    v_fee := case when v_kind = 'fixed' then v_fixed else round(v_rent.amount::numeric * v_percent / 100)::bigint end;
    continue when v_fee <= 0;
    insert into rentals.charges (lease_id, type, amount_centavos, due_date, description, source_table, source_id)
    values (
      v_rent.lease_id, 'late_fee', v_fee, v_today,
      'Late fee for rent ' || to_char(v_rent.period_start, 'FMMon FMDD, YYYY') || ' to ' || to_char(v_rent.period_end, 'FMMon FMDD, YYYY'),
      'charges', v_rent.id
    )
    returning id into v_id;
    charge_id := v_id;
    lease_id := v_rent.lease_id;
    profile_id := v_rent.profile_id;
    amount_centavos := v_fee;
    return next;
  end loop;
end
$$;

revoke all on function rentals.add_late_fees(date) from public, anon, authenticated;
grant execute on function rentals.add_late_fees(date) to app_rentals;

-- ---------------------------------------------------------------------------
-- Rule 40: which reminders are due today. Scheduled job 6 (SPEC §8.3).
--
--   before  from `reminder_days_before` days ahead, up to the day before
--   due     from the due date, until the "after" reminder takes over
--   after   from `reminder_days_after` days past the due date
--
-- One row per open charge of an active or ended lease that is inside one of
-- the windows. Each kind is sent once per charge: notify() keeps that, by
-- the de-duplication key the job builds from the charge and the kind.
-- ---------------------------------------------------------------------------

create or replace function rentals.payment_reminders(p_today date default null)
returns table (charge_id uuid, profile_id uuid, kind text, due_date date, balance_centavos bigint, label text)
language sql
stable
security definer
set search_path = ''
as $$
  select
    c.id,
    t.profile_id,
    case
      when d.today < c.due_date then 'before'
      when d.today < c.due_date + d.days_after then 'due'
      else 'after'
    end,
    c.due_date,
    c.amount_centavos - c.paid_centavos,
    coalesce(nullif(c.description, ''), initcap(replace(c.type, '_', ' ')))
  from (
    select
      coalesce(p_today, rentals.manila_today()) as today,
      greatest(0, rentals.setting_number('reminder_days_before', 3))::integer as days_before,
      greatest(0, rentals.setting_number('reminder_days_after', 3))::integer as days_after
  ) d
  join rentals.charges c on c.status in ('unpaid', 'partial') and c.due_date - d.days_before <= d.today
  join rentals.leases l on l.id = c.lease_id and l.status in ('active', 'ended')
  join rentals.tenants t on t.id = l.tenant_id
  order by c.due_date, c.id
$$;

revoke all on function rentals.payment_reminders(date) from public, anon, authenticated;
grant execute on function rentals.payment_reminders(date) to app_rentals;

-- ---------------------------------------------------------------------------
-- Row Level Security
--
-- payments, payment_allocations, receipts
--   the payer, or the tenant of the lease : read their own
--   staff, admin                          : read all
--   caretaker, employee                   : nothing (no money screens; SPEC §4)
-- ledger_entries
--   staff, admin : read all
--   everyone else: nothing
-- Nobody writes any of them directly: the functions above are the only way.
-- ---------------------------------------------------------------------------

-- True when the signed-in person paid it, or is the tenant of its lease.
create or replace function rentals.is_own_payment(p_payment_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from rentals.payments p
    where p.id = p_payment_id
      and (
        p.payer_id = (select auth.uid())
        or exists (
          select 1 from rentals.leases l
          where l.id = p.lease_id and l.tenant_id = (select rentals.my_tenant_id())
        )
      )
  )
$$;

revoke all on function rentals.is_own_payment(uuid) from public, anon;
grant execute on function rentals.is_own_payment(uuid) to authenticated, app_rentals;

alter table rentals.payments enable row level security;

revoke all on rentals.payments from public, anon, authenticated;
grant select on rentals.payments to authenticated;
grant select, insert, update on rentals.payments to app_rentals;

drop policy if exists payments_select_office on rentals.payments;
create policy payments_select_office on rentals.payments
  for select to authenticated
  using ((select rentals.is_staff()));

drop policy if exists payments_select_own on rentals.payments;
create policy payments_select_own on rentals.payments
  for select to authenticated
  using (
    payer_id = (select auth.uid())
    or exists (
      select 1 from rentals.leases l
      where l.id = payments.lease_id and l.tenant_id = (select rentals.my_tenant_id())
    )
  );

alter table rentals.payment_allocations enable row level security;

revoke all on rentals.payment_allocations from public, anon, authenticated;
grant select on rentals.payment_allocations to authenticated;
grant select, insert on rentals.payment_allocations to app_rentals;

drop policy if exists payment_allocations_select_office on rentals.payment_allocations;
create policy payment_allocations_select_office on rentals.payment_allocations
  for select to authenticated
  using ((select rentals.is_staff()));

drop policy if exists payment_allocations_select_own on rentals.payment_allocations;
create policy payment_allocations_select_own on rentals.payment_allocations
  for select to authenticated
  using (rentals.is_own_payment(payment_id));

alter table rentals.receipts enable row level security;

revoke all on rentals.receipts from public, anon, authenticated;
grant select on rentals.receipts to authenticated;
grant select, insert on rentals.receipts to app_rentals;

drop policy if exists receipts_select_office on rentals.receipts;
create policy receipts_select_office on rentals.receipts
  for select to authenticated
  using ((select rentals.is_staff()));

drop policy if exists receipts_select_own on rentals.receipts;
create policy receipts_select_own on rentals.receipts
  for select to authenticated
  using (rentals.is_own_payment(payment_id));

alter table rentals.ledger_entries enable row level security;

revoke all on rentals.ledger_entries from public, anon, authenticated;
grant select on rentals.ledger_entries to authenticated;
grant select, insert on rentals.ledger_entries to app_rentals;

drop policy if exists ledger_entries_select_office on rentals.ledger_entries;
create policy ledger_entries_select_office on rentals.ledger_entries
  for select to authenticated
  using ((select rentals.is_staff()));
