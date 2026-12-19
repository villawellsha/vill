-- Triple R Rentals · build step 12 · orders, online payments, webhooks, refunds.
--
--   rule 28  an order's amounts are computed here from `charges`; the
--            browser sends which charges, never an amount
--   rule 29  an order is a fixed list paid by one person; it expires when
--            unpaid, and an expired order cannot be paid
--   rule 31  a payment is counted once: each webhook event id is stored
--            under a unique constraint, and a second delivery is ignored
--   rule 32  only a verified webhook (the server checks the signature before
--            calling in here) or a staff action marks anything paid
--   rule 36  when a refund succeeds the charge is recomputed, the ledger is
--            written, and the order is `refunded` once nothing of it remains
--            paid; a refund is never more than what was paid
--
-- The payment gateway itself is spoken to by the server (lib/payments).
-- Nothing here holds a key, a card number or a raw webhook body: a webhook
-- event is kept as its id, its type and the few values the rules use.
--
-- Money that arrives for an order that can no longer be paid (expired or
-- cancelled, or already paid once) is real money: it is recorded as a
-- payment, applied to nothing, and refunded in full automatically.

-- ---------------------------------------------------------------------------
-- orders, order_items
-- ---------------------------------------------------------------------------

create table if not exists rentals.orders (
  id uuid primary key default gen_random_uuid(),
  payer_id uuid not null references rentals.profiles (id) on delete restrict,
  purpose text not null constraint orders_purpose_check check (purpose in ('charges', 'holding_fee')),
  lease_id uuid references rentals.leases (id) on delete restrict,
  reservation_id uuid references rentals.reservations (id) on delete restrict,
  total_centavos bigint not null constraint orders_total_check check (total_centavos > 0),
  status text not null default 'pending'
    constraint orders_status_check check (status in ('pending', 'paid', 'expired', 'cancelled', 'refunded')),
  expires_at timestamptz not null,
  -- The gateway's own id for the hosted checkout, and where the payer is sent.
  provider text,
  gateway_reference text,
  checkout_url text constraint orders_checkout_url_check check (checkout_url is null or checkout_url ~ '^https://'),
  paid_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint orders_target_check check (
    (purpose = 'charges' and lease_id is not null and reservation_id is null)
    or (purpose = 'holding_fee' and reservation_id is not null and lease_id is null)
  )
);

create unique index if not exists orders_gateway_reference_unique on rentals.orders (gateway_reference)
  where gateway_reference is not null;
create index if not exists orders_payer_idx on rentals.orders (payer_id, created_at desc);
create index if not exists orders_pending_idx on rentals.orders (expires_at) where status = 'pending';
create index if not exists orders_lease_idx on rentals.orders (lease_id);
create index if not exists orders_reservation_idx on rentals.orders (reservation_id);

drop trigger if exists orders_touch on rentals.orders;
create trigger orders_touch
  before update on rentals.orders
  for each row execute function rentals.touch();

-- An order is a fixed list (rule 29): who pays, for what and how much never
-- change. Its status moves only inside a rule, and only forward.
create or replace function rentals.orders_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('rentals.order_rule', true), '') <> 'on' then
    raise exception 'An order is not edited.' using errcode = 'P0001';
  end if;
  if new.payer_id <> old.payer_id or new.purpose <> old.purpose or new.total_centavos <> old.total_centavos
     or new.lease_id is distinct from old.lease_id or new.reservation_id is distinct from old.reservation_id
     or new.expires_at <> old.expires_at
     or (old.gateway_reference is not null and new.gateway_reference is distinct from old.gateway_reference) then
    raise exception 'An order is not edited.' using errcode = 'P0001';
  end if;
  if new.status <> old.status and not (
       (old.status = 'pending' and new.status in ('paid', 'expired', 'cancelled'))
       or (old.status = 'paid' and new.status = 'refunded')
     ) then
    raise exception 'This order is already %.', old.status using errcode = 'P0001';
  end if;
  return new;
end
$$;

revoke all on function rentals.orders_guard() from public, anon, authenticated;

drop trigger if exists orders_guard on rentals.orders;
create trigger orders_guard
  before update on rentals.orders
  for each row execute function rentals.orders_guard();

drop trigger if exists orders_no_delete on rentals.orders;
create trigger orders_no_delete
  before delete on rentals.orders
  for each row execute function rentals.refuse_change();

drop trigger if exists orders_no_truncate on rentals.orders;
create trigger orders_no_truncate
  before truncate on rentals.orders
  for each statement execute function rentals.refuse_change();

create table if not exists rentals.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references rentals.orders (id) on delete restrict,
  charge_id uuid references rentals.charges (id) on delete restrict,
  reservation_id uuid references rentals.reservations (id) on delete restrict,
  description text not null default '' constraint order_items_description_length check (char_length(description) <= 300),
  amount_centavos bigint not null constraint order_items_amount_check check (amount_centavos > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),  -- by convention; never changes
  constraint order_items_target_check check (num_nonnulls(charge_id, reservation_id) = 1)
);

create index if not exists order_items_order_idx on rentals.order_items (order_id);
create index if not exists order_items_charge_idx on rentals.order_items (charge_id);

drop trigger if exists order_items_append_only on rentals.order_items;
create trigger order_items_append_only
  before update or delete on rentals.order_items
  for each row execute function rentals.refuse_change();

drop trigger if exists order_items_no_truncate on rentals.order_items;
create trigger order_items_no_truncate
  before truncate on rentals.order_items
  for each statement execute function rentals.refuse_change();

-- ---------------------------------------------------------------------------
-- payments: the order a gateway payment came through.
-- ---------------------------------------------------------------------------

alter table rentals.payments add column if not exists order_id uuid references rentals.orders (id) on delete restrict;
create index if not exists payments_order_idx on rentals.payments (order_id);

-- Replaces the guard of 0014: the order of a payment never changes either.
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
     or new.order_id is distinct from old.order_id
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

-- ---------------------------------------------------------------------------
-- refunds
--   channel  gateway  sent back through the payment gateway; `pending` until
--                     the gateway says it succeeded or failed
--            offline  handed back by staff in cash or by transfer; recorded
--                     as done when staff enter it
--   sent_at  set just before the gateway is asked. A refund that was sent
--            but has no gateway id is never sent again by itself: a person
--            checks the gateway first, so money is not sent back twice.
-- ---------------------------------------------------------------------------

create table if not exists rentals.refunds (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references rentals.payments (id) on delete restrict,
  amount_centavos bigint not null constraint refunds_amount_check check (amount_centavos > 0),
  reason text not null constraint refunds_reason_length check (char_length(btrim(reason)) between 3 and 500),
  status text not null default 'pending'
    constraint refunds_status_check check (status in ('pending', 'succeeded', 'failed')),
  channel text not null constraint refunds_channel_check check (channel in ('gateway', 'offline')),
  -- True when a rule made it (a late payment, a cancellation policy), false when staff asked for it.
  automatic boolean not null default false,
  gateway_refund_id text,
  reference text not null default '' constraint refunds_reference_length check (char_length(reference) <= 100),
  approved_by uuid,
  sent_at timestamptz,
  succeeded_at timestamptz,
  failed_at timestamptz,
  failed_reason text not null default '' constraint refunds_failed_reason_length check (char_length(failed_reason) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists refunds_gateway_refund_unique on rentals.refunds (gateway_refund_id)
  where gateway_refund_id is not null;
create index if not exists refunds_payment_idx on rentals.refunds (payment_id);
create index if not exists refunds_pending_idx on rentals.refunds (created_at) where status = 'pending';

drop trigger if exists refunds_touch on rentals.refunds;
create trigger refunds_touch
  before update on rentals.refunds
  for each row execute function rentals.touch();

create or replace function rentals.refunds_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('rentals.refund_rule', true), '') <> 'on' then
    raise exception 'A refund is not edited.' using errcode = 'P0001';
  end if;
  if new.payment_id <> old.payment_id or new.amount_centavos <> old.amount_centavos
     or new.channel <> old.channel or new.reason <> old.reason
     or (old.gateway_refund_id is not null and new.gateway_refund_id is distinct from old.gateway_refund_id) then
    raise exception 'A refund is not edited.' using errcode = 'P0001';
  end if;
  if new.status <> old.status and old.status <> 'pending' then
    raise exception 'This refund already %.', old.status using errcode = 'P0001';
  end if;
  return new;
end
$$;

revoke all on function rentals.refunds_guard() from public, anon, authenticated;

drop trigger if exists refunds_guard on rentals.refunds;
create trigger refunds_guard
  before update on rentals.refunds
  for each row execute function rentals.refunds_guard();

drop trigger if exists refunds_no_delete on rentals.refunds;
create trigger refunds_no_delete
  before delete on rentals.refunds
  for each row execute function rentals.refuse_change();

drop trigger if exists refunds_no_truncate on rentals.refunds;
create trigger refunds_no_truncate
  before truncate on rentals.refunds
  for each statement execute function rentals.refuse_change();

-- ---------------------------------------------------------------------------
-- webhook_events (rule 31). `payload` is not the body the gateway sent: it
-- holds only the ids, the amount and the status the rules use.
-- ---------------------------------------------------------------------------

create table if not exists rentals.webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null constraint webhook_events_provider_length check (char_length(provider) between 1 and 40),
  event_id text not null constraint webhook_events_event_id_length check (char_length(event_id) between 1 and 200),
  type text not null default '' constraint webhook_events_type_length check (char_length(type) <= 100),
  payload jsonb not null default '{}'::jsonb,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  result text not null default '' constraint webhook_events_result_length check (char_length(result) <= 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint webhook_events_event_unique unique (provider, event_id)
);

create index if not exists webhook_events_received_idx on rentals.webhook_events (received_at desc);

drop trigger if exists webhook_events_touch on rentals.webhook_events;
create trigger webhook_events_touch
  before update on rentals.webhook_events
  for each row execute function rentals.touch();

drop trigger if exists webhook_events_no_delete on rentals.webhook_events;
create trigger webhook_events_no_delete
  before delete on rentals.webhook_events
  for each row execute function rentals.refuse_change();

drop trigger if exists webhook_events_no_truncate on rentals.webhook_events;
create trigger webhook_events_no_truncate
  before truncate on rentals.webhook_events
  for each statement execute function rentals.refuse_change();

-- ---------------------------------------------------------------------------
-- Small internal helpers
-- ---------------------------------------------------------------------------

-- "₱1,234.50", for messages raised by rules.
create or replace function rentals.pesos(p_centavos bigint)
returns text
language sql
immutable
set search_path = ''
as $$
  select '₱' || trim(to_char(p_centavos / 100.0, 'FM999,999,999,990.00'))
$$;

revoke all on function rentals.pesos(bigint) from public, anon, authenticated;

-- What a charge is called on an order line, the same words a receipt uses.
create or replace function rentals.charge_text(p_charge_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(nullif(c.description, ''), initcap(replace(c.type, '_', ' ')))
    || case when c.period_start is not null
         then ': ' || to_char(c.period_start, 'FMMon FMDD, YYYY') || ' to ' || to_char(c.period_end, 'FMMon FMDD, YYYY')
         else '' end
  from rentals.charges c where c.id = p_charge_id
$$;

revoke all on function rentals.charge_text(uuid) from public, anon, authenticated;

-- Moves an order to a new status. Internal.
create or replace function rentals.order_set_status(p_order_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_previous text := coalesce(current_setting('rentals.order_rule', true), '');
begin
  perform set_config('rentals.order_rule', 'on', true);
  update rentals.orders o
  set status = p_status,
      paid_at = case when p_status = 'paid' then coalesce(o.paid_at, now()) else o.paid_at end,
      closed_at = case when p_status in ('expired', 'cancelled', 'refunded') then now() else o.closed_at end
  where o.id = p_order_id;
  perform set_config('rentals.order_rule', v_previous, true);
end
$$;

revoke all on function rentals.order_set_status(uuid, text) from public, anon, authenticated;

-- Replaces the function of 0014: money that a refund on its way will take
-- is held back, so it cannot be applied to a charge in the meantime.
create or replace function rentals.payment_unapplied(p_payment_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select greatest(
       0,
       p.amount_centavos - p.applied_centavos - p.refunded_centavos
         - coalesce((select sum(r.amount_centavos) from rentals.refunds r
                     where r.payment_id = p.id and r.status = 'pending'), 0)
     )
     from rentals.payments p where p.id = p_payment_id and p.status = 'confirmed'),
    0
  )::bigint
$$;

revoke all on function rentals.payment_unapplied(uuid) from public, anon, authenticated;

-- Replaces payment_confirm(uuid) of 0014 with one that can confirm a payment
-- without applying it (money that will be refunded in full). Callers that
-- give one argument get the old behaviour.
drop function if exists rentals.payment_confirm(uuid);

create or replace function rentals.payment_confirm(p_payment_id uuid, p_apply boolean default true)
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

  if p_apply then
    perform rentals.payment_apply(p_payment_id, v_payment.target_charge_ids, true, null);
  end if;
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

revoke all on function rentals.payment_confirm(uuid, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Orders for charges (rules 28, 29)
-- ---------------------------------------------------------------------------

-- A tenant starts an online payment for charges of their own lease. The
-- browser sends which charges; each line is what is still owed on that
-- charge, read here. Any other checkout the person left open for the same
-- lease is cancelled, so one person has one live checkout per lease.
create or replace function rentals.create_charges_order(p_charge_ids uuid[])
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
  v_ids uuid[];
  v_found integer;
  v_leases integer;
  v_lease_id uuid;
  v_total bigint;
  v_lease rentals.leases%rowtype;
  v_minutes integer := greatest(1, rentals.setting_number('order_expiry_minutes', 30))::integer;
  v_old uuid;
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in to pay.' using errcode = '42501';
  end if;
  select array_agg(distinct wanted.id) into v_ids from unnest(coalesce(p_charge_ids, '{}')) as wanted(id) where wanted.id is not null;
  if v_ids is null then
    raise exception 'Tick at least one charge to pay.' using errcode = 'P0001';
  end if;
  if cardinality(v_ids) > 60 then
    raise exception 'That is too many charges for one payment. Tick fewer.' using errcode = 'P0001';
  end if;

  select count(*), count(distinct c.lease_id), (array_agg(c.lease_id))[1], coalesce(sum(c.amount_centavos - c.paid_centavos), 0)
  into v_found, v_leases, v_lease_id, v_total
  from rentals.charges c
  where c.id = any (v_ids) and c.status in ('unpaid', 'partial');

  if v_found > 0 then
    select * into v_lease from rentals.leases l where l.id = v_lease_id;
  end if;
  if v_found = 0 or v_lease.tenant_id is null or v_lease.tenant_id is distinct from (select rentals.my_tenant_id()) then
    -- The same answer whether the charge is missing, paid or someone else's.
    raise exception 'Those charges could not be found. Reload the page and try again.' using errcode = 'P0002';
  end if;
  if v_found <> cardinality(v_ids) then
    raise exception 'One of the charges is no longer open. Reload the page and try again.' using errcode = 'P0001';
  end if;
  if v_leases <> 1 then
    raise exception 'Pay the charges of one lease at a time.' using errcode = 'P0001';
  end if;
  if v_lease.status not in ('active', 'ended') then
    raise exception 'A payment can be made on an active or ended lease.' using errcode = 'P0001';
  end if;
  if v_total <= 0 then
    raise exception 'Nothing is owed on those charges.' using errcode = 'P0001';
  end if;

  -- SPEC §7: a ceiling on how many checkouts one person starts.
  if (select count(*) from rentals.orders o where o.payer_id = v_me and o.created_at > now() - interval '1 hour') >= 10 then
    raise exception 'You have started several payments in the last hour. Please wait an hour before starting another.' using errcode = 'P0001';
  end if;

  for v_old in
    select o.id from rentals.orders o
    where o.payer_id = v_me and o.lease_id = v_lease_id and o.purpose = 'charges' and o.status = 'pending'
    for update
  loop
    perform rentals.order_set_status(v_old, 'cancelled');
  end loop;

  insert into rentals.orders (payer_id, purpose, lease_id, total_centavos, expires_at)
  values (v_me, 'charges', v_lease_id, v_total, now() + make_interval(mins => v_minutes))
  returning id into v_id;

  insert into rentals.order_items (order_id, charge_id, description, amount_centavos)
  select v_id, c.id, left(rentals.charge_text(c.id), 300), c.amount_centavos - c.paid_centavos
  from rentals.charges c
  where c.id = any (v_ids)
  order by c.due_date, rentals.charge_type_rank(c.type), c.created_at, c.id;

  return v_id;
end
$$;

revoke all on function rentals.create_charges_order(uuid[]) from public, anon;
grant execute on function rentals.create_charges_order(uuid[]) to authenticated;

-- The server stores where the gateway's hosted checkout is. Once.
create or replace function rentals.order_attach_checkout(p_order_id uuid, p_provider text, p_reference text, p_url text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_previous text := coalesce(current_setting('rentals.order_rule', true), '');
begin
  if coalesce(btrim(p_reference), '') = '' or coalesce(p_url, '') !~ '^https://' then
    raise exception 'The checkout address is not valid.' using errcode = 'P0001';
  end if;
  perform set_config('rentals.order_rule', 'on', true);
  update rentals.orders o
  set provider = left(p_provider, 40), gateway_reference = p_reference, checkout_url = p_url
  where o.id = p_order_id and o.status = 'pending' and o.gateway_reference is null;
  if not found then
    perform set_config('rentals.order_rule', v_previous, true);
    raise exception 'This order is not waiting for a checkout.' using errcode = 'P0001';
  end if;
  perform set_config('rentals.order_rule', v_previous, true);
end
$$;

revoke all on function rentals.order_attach_checkout(uuid, text, text, text) from public, anon, authenticated;
grant execute on function rentals.order_attach_checkout(uuid, text, text, text) to app_rentals;

-- The payer (or office staff) cancels a checkout that has not been paid.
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
end
$$;

revoke all on function rentals.cancel_order(uuid) from public, anon;
grant execute on function rentals.cancel_order(uuid) to authenticated;

-- Rule 29, scheduled job 1 (SPEC §8.3): unpaid orders past their time
-- expire. Running it again changes nothing. Returns the orders it expired,
-- so the server can close their hosted checkouts and tell the payers.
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
    select o.id, o.payer_id, o.gateway_reference, o.purpose from rentals.orders o
    where o.status = 'pending' and o.expires_at <= v_now
    order by o.expires_at, o.id
    for update
  loop
    perform rentals.order_set_status(v_order.id, 'expired');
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

-- SPEC §12.1: where the scheduled route runs only once a day, expiry is also
-- checked whenever a listing or a checkout is opened. Anyone may ask; it
-- only does what is already due.
create or replace function rentals.expire_stale()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform rentals.expire_unpaid_orders(now());
end
$$;

revoke all on function rentals.expire_stale() from public;
grant execute on function rentals.expire_stale() to anon, authenticated, app_rentals;

-- ---------------------------------------------------------------------------
-- Refunds (rule 36)
-- ---------------------------------------------------------------------------

-- What of a payment can still be refunded: what was paid, less what was
-- refunded and what is on its way back.
create or replace function rentals.payment_refundable(p_payment_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select p.amount_centavos - p.refunded_centavos
       - coalesce((select sum(r.amount_centavos) from rentals.refunds r
                   where r.payment_id = p.id and r.status = 'pending'), 0)
     from rentals.payments p where p.id = p_payment_id and p.status = 'confirmed'),
    0
  )::bigint
$$;

revoke all on function rentals.payment_refundable(uuid) from public, anon, authenticated;

-- A refund has succeeded: the money is taken first from what the payment has
-- not applied, then off its charges, the latest due first, so the oldest
-- charges stay paid. Each charge is recomputed (rule 16), the ledger gets one
-- row, and the order is `refunded` once nothing of it remains paid.
-- A refund that already succeeded is left as it is.
create or replace function rentals.refund_succeed(p_refund_id uuid, p_gateway_refund_id text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refund rentals.refunds%rowtype;
  v_payment rentals.payments%rowtype;
  v_previous_refund text := coalesce(current_setting('rentals.refund_rule', true), '');
  v_previous_payment text := coalesce(current_setting('rentals.payment_rule', true), '');
  v_free bigint;
  v_left bigint;
  v_take bigint;
  v_row record;
begin
  select * into v_refund from rentals.refunds r where r.id = p_refund_id for update;
  if not found then
    raise exception 'That refund could not be found.' using errcode = 'P0002';
  end if;
  if v_refund.status <> 'pending' then
    return;
  end if;
  select * into v_payment from rentals.payments p where p.id = v_refund.payment_id for update;
  if v_refund.amount_centavos > v_payment.amount_centavos - v_payment.refunded_centavos then
    raise exception 'A refund can never be more than what was paid.' using errcode = 'P0001';
  end if;

  v_free := v_payment.amount_centavos - v_payment.applied_centavos - v_payment.refunded_centavos;
  v_left := greatest(0, v_refund.amount_centavos - v_free);
  for v_row in
    select c.id, sum(a.amount_centavos) as applied
    from rentals.payment_allocations a
    join rentals.charges c on c.id = a.charge_id
    where a.payment_id = v_payment.id
    group by c.id, c.due_date, c.type, c.created_at
    having sum(a.amount_centavos) > 0
    order by c.due_date desc, rentals.charge_type_rank(c.type) desc, c.created_at desc, c.id desc
  loop
    exit when v_left <= 0;
    v_take := least(v_left, v_row.applied);
    insert into rentals.payment_allocations (payment_id, charge_id, amount_centavos, refund_id, reason)
    values (v_payment.id, v_row.id, -v_take, p_refund_id, 'Refunded');
    v_left := v_left - v_take;
  end loop;

  perform set_config('rentals.payment_rule', 'on', true);
  update rentals.payments p
  set refunded_centavos = p.refunded_centavos + v_refund.amount_centavos
  where p.id = v_payment.id;
  perform set_config('rentals.payment_rule', v_previous_payment, true);

  perform set_config('rentals.refund_rule', 'on', true);
  update rentals.refunds r
  set status = 'succeeded', succeeded_at = now(),
      gateway_refund_id = coalesce(r.gateway_refund_id, nullif(btrim(p_gateway_refund_id), ''))
  where r.id = p_refund_id;
  perform set_config('rentals.refund_rule', v_previous_refund, true);

  insert into rentals.ledger_entries (type, amount_centavos, direction, lease_id, tenant_id, payment_id, refund_id, note, created_by)
  values (
    'refund', v_refund.amount_centavos, 'out', v_payment.lease_id,
    (select l.tenant_id from rentals.leases l where l.id = v_payment.lease_id),
    v_payment.id, p_refund_id, left(v_refund.reason, 500), v_refund.approved_by
  );

  if v_payment.order_id is not null
     and exists (select 1 from rentals.orders o where o.id = v_payment.order_id and o.status = 'paid')
     and not exists (
       select 1 from rentals.payments p
       where p.order_id = v_payment.order_id and p.status = 'confirmed' and p.refunded_centavos < p.amount_centavos
     ) then
    perform rentals.order_set_status(v_payment.order_id, 'refunded');
  end if;
end
$$;

revoke all on function rentals.refund_succeed(uuid, text) from public, anon, authenticated;
grant execute on function rentals.refund_succeed(uuid, text) to app_rentals;

-- A refund did not go through. Nothing was taken off any charge; the money
-- it held back on the payment is free again.
create or replace function rentals.refund_fail(p_refund_id uuid, p_reason text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_previous text := coalesce(current_setting('rentals.refund_rule', true), '');
begin
  perform set_config('rentals.refund_rule', 'on', true);
  update rentals.refunds r
  set status = 'failed', failed_at = now(), failed_reason = left(coalesce(p_reason, ''), 300)
  where r.id = p_refund_id and r.status = 'pending';
  perform set_config('rentals.refund_rule', v_previous, true);
end
$$;

revoke all on function rentals.refund_fail(uuid, text) from public, anon, authenticated;
grant execute on function rentals.refund_fail(uuid, text) to app_rentals;

-- Opens a refund. Internal: the callers check who may. An offline refund is
-- done when it is entered; a gateway refund waits for the gateway.
create or replace function rentals.refund_open(
  p_payment_id uuid,
  p_amount_centavos bigint,
  p_reason text,
  p_channel text,
  p_automatic boolean default false,
  p_reference text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment rentals.payments%rowtype;
  v_can bigint;
  v_id uuid;
begin
  select * into v_payment from rentals.payments p where p.id = p_payment_id for update;
  if not found then
    raise exception 'That payment could not be found.' using errcode = 'P0002';
  end if;
  if v_payment.status <> 'confirmed' then
    raise exception 'Only a confirmed payment can be refunded.' using errcode = 'P0001';
  end if;
  if p_amount_centavos is null or p_amount_centavos <= 0 then
    raise exception 'Enter the amount to refund.' using errcode = 'P0001';
  end if;
  v_can := rentals.payment_refundable(p_payment_id);
  if p_amount_centavos > v_can then
    raise exception 'A refund can never be more than what was paid. Up to % can still be refunded on this payment.', rentals.pesos(v_can)
      using errcode = 'P0001';
  end if;
  if p_channel is null or p_channel not in ('gateway', 'offline') then
    raise exception 'Choose how the money goes back.' using errcode = '22023';
  end if;
  if p_channel = 'gateway' and (v_payment.method <> 'gateway' or v_payment.gateway_payment_id is null) then
    raise exception 'Only a payment made online can be refunded through the gateway.' using errcode = 'P0001';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 or char_length(btrim(p_reason)) > 500 then
    raise exception 'Give a reason for the refund.' using errcode = 'P0001';
  end if;

  insert into rentals.refunds (payment_id, amount_centavos, reason, channel, automatic, reference, approved_by)
  values (
    p_payment_id, p_amount_centavos, btrim(p_reason), p_channel, coalesce(p_automatic, false),
    left(btrim(coalesce(p_reference, '')), 100), (select auth.uid())
  )
  returning id into v_id;
  if p_channel = 'offline' then
    perform rentals.refund_succeed(v_id, null);
  end if;
  return v_id;
end
$$;

revoke all on function rentals.refund_open(uuid, bigint, text, text, boolean, text) from public, anon, authenticated;

-- Office staff ask for a refund. SPEC §5.5: staff may refund up to the limit
-- in settings; more needs an admin. The limit counts everything already
-- refunded or on its way back on the same payment, so it cannot be passed in
-- several smaller refunds.
create or replace function rentals.request_refund(
  p_payment_id uuid,
  p_amount_centavos bigint,
  p_reason text,
  p_channel text,
  p_reference text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit bigint := greatest(0, rentals.setting_number('staff_refund_limit_centavos', 500000))::bigint;
  v_before bigint;
  v_id uuid;
begin
  if (select auth.uid()) is null or not (select rentals.is_staff()) then
    raise exception 'Only office staff can refund a payment.' using errcode = '42501';
  end if;
  if not (select rentals.is_admin()) then
    select coalesce(sum(r.amount_centavos), 0) into v_before
    from rentals.refunds r where r.payment_id = p_payment_id and r.status in ('pending', 'succeeded');
    if v_before + coalesce(p_amount_centavos, 0) > v_limit then
      raise exception 'Staff may refund up to % on one payment. A larger refund needs an admin.', rentals.pesos(v_limit)
        using errcode = '42501';
    end if;
  end if;
  v_id := rentals.refund_open(p_payment_id, p_amount_centavos, p_reason, p_channel, false, p_reference);
  perform rentals.audit_write(
    'refund.requested', 'refunds', v_id::text, null,
    jsonb_build_object('payment_id', p_payment_id, 'amount_centavos', p_amount_centavos, 'channel', p_channel, 'reason', btrim(p_reason))
  );
  return v_id;
end
$$;

revoke all on function rentals.request_refund(uuid, bigint, text, text, text) from public, anon;
grant execute on function rentals.request_refund(uuid, bigint, text, text, text) to authenticated;

-- The server marks a gateway refund as being sent, just before it asks the
-- gateway. True only for the one caller that gets to send it.
create or replace function rentals.refund_mark_sent(p_refund_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_previous text := coalesce(current_setting('rentals.refund_rule', true), '');
  v_claimed boolean;
begin
  perform set_config('rentals.refund_rule', 'on', true);
  update rentals.refunds r set sent_at = now()
  where r.id = p_refund_id and r.status = 'pending' and r.channel = 'gateway'
    and r.sent_at is null and r.gateway_refund_id is null;
  v_claimed := found;
  perform set_config('rentals.refund_rule', v_previous, true);
  return v_claimed;
end
$$;

revoke all on function rentals.refund_mark_sent(uuid) from public, anon, authenticated;
grant execute on function rentals.refund_mark_sent(uuid) to app_rentals;

-- The server stores the gateway's id for a refund it has just asked for.
create or replace function rentals.refund_attach_gateway(p_refund_id uuid, p_gateway_refund_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_previous text := coalesce(current_setting('rentals.refund_rule', true), '');
begin
  perform set_config('rentals.refund_rule', 'on', true);
  update rentals.refunds r set gateway_refund_id = p_gateway_refund_id
  where r.id = p_refund_id and r.gateway_refund_id is null and coalesce(btrim(p_gateway_refund_id), '') <> '';
  perform set_config('rentals.refund_rule', v_previous, true);
end
$$;

revoke all on function rentals.refund_attach_gateway(uuid, text) from public, anon, authenticated;
grant execute on function rentals.refund_attach_gateway(uuid, text) to app_rentals;

-- A person settles a gateway refund that is still waiting, after looking at
-- the gateway's own records. Staff may cancel one that was never sent.
-- Anything that was sent is settled by an admin, because the answer says
-- whether money left the account.
create or replace function rentals.resolve_refund(p_refund_id uuid, p_succeeded boolean, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_refund rentals.refunds%rowtype;
  v_note text := btrim(coalesce(p_note, ''));
begin
  if (select auth.uid()) is null or not (select rentals.is_staff()) then
    raise exception 'Only office staff can settle a refund.' using errcode = '42501';
  end if;
  if char_length(v_note) < 3 or char_length(v_note) > 300 then
    raise exception 'Write what you found, up to 300 characters.' using errcode = 'P0001';
  end if;
  select * into v_refund from rentals.refunds r where r.id = p_refund_id for update;
  if not found then
    raise exception 'That refund could not be found.' using errcode = 'P0002';
  end if;
  if v_refund.status <> 'pending' then
    raise exception 'This refund already %.', v_refund.status using errcode = 'P0001';
  end if;
  if (coalesce(p_succeeded, false) or v_refund.sent_at is not null) and not (select rentals.is_admin()) then
    raise exception 'Only an admin can settle a refund that was sent to the gateway.' using errcode = '42501';
  end if;
  if coalesce(p_succeeded, false) then
    perform rentals.refund_succeed(p_refund_id, null);
  else
    perform rentals.refund_fail(p_refund_id, v_note);
  end if;
  perform rentals.audit_write(
    'refund.settled_by_hand', 'refunds', p_refund_id::text,
    jsonb_build_object('status', 'pending'),
    jsonb_build_object('status', case when coalesce(p_succeeded, false) then 'succeeded' else 'failed' end, 'note', v_note)
  );
end
$$;

revoke all on function rentals.resolve_refund(uuid, boolean, text) from public, anon;
grant execute on function rentals.resolve_refund(uuid, boolean, text) to authenticated;

-- ---------------------------------------------------------------------------
-- A verified "paid" event from the gateway (rules 29, 31, 32). Internal.
--
-- Returns what happened, for the server to tell the people concerned:
--   paid              the order is paid and the payment applied
--   late_refunded     the order could no longer be paid; the money was
--                     recorded and a full refund opened
--   duplicate_payment this gateway payment was already counted
--   unknown_order     no order has this checkout
--   amount_mismatch   the gateway's amount is not the order's total; nothing
--                     was recorded and the office must look at it
-- ---------------------------------------------------------------------------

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

  v_on_time := v_order.status = 'pending' and v_paid_at <= v_order.expires_at;
  if v_on_time then
    perform rentals.order_set_status(v_order.id, 'paid');
    perform rentals.payment_confirm(v_payment, true);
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
  return jsonb_build_object(
    'result', 'late_refunded', 'order_id', v_order.id, 'payment_id', v_payment, 'refund_id', v_refund, 'payer_id', v_order.payer_id
  );
end
$$;

revoke all on function rentals.order_mark_paid(text, text, bigint, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Rule 31: one verified webhook event, counted once.
--
-- The server calls this only after it has checked the signature (rule 32).
-- p_type is the server's own name for the event:
--   payment.paid     payload: order_reference, gateway_payment_id,
--                             amount_centavos, paid_at (ISO time, optional)
--   refund.updated   payload: gateway_refund_id, refund_status
--   anything else    stored and ignored
-- The event id is stored first. A second delivery of the same id finds the
-- row and returns `duplicate` without doing anything. If the work fails,
-- the whole call is rolled back, the id with it, so the gateway's next
-- attempt is processed.
-- ---------------------------------------------------------------------------

create or replace function rentals.webhook_record(p_provider text, p_event_id text, p_type text, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event uuid;
  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);
  v_out jsonb;
  v_refund rentals.refunds%rowtype;
begin
  if coalesce(btrim(p_provider), '') = '' or coalesce(btrim(p_event_id), '') = '' then
    raise exception 'A webhook event needs a provider and an id.' using errcode = 'P0001';
  end if;
  insert into rentals.webhook_events (provider, event_id, type, payload)
  values (p_provider, p_event_id, left(coalesce(p_type, ''), 100), v_payload)
  on conflict (provider, event_id) do nothing
  returning id into v_event;
  if v_event is null then
    return jsonb_build_object('result', 'duplicate');
  end if;

  if p_type = 'payment.paid' then
    v_out := rentals.order_mark_paid(
      v_payload ->> 'order_reference',
      v_payload ->> 'gateway_payment_id',
      (v_payload ->> 'amount_centavos')::bigint,
      (v_payload ->> 'paid_at')::timestamptz
    );
  elsif p_type = 'refund.updated' then
    select * into v_refund from rentals.refunds r where r.gateway_refund_id = v_payload ->> 'gateway_refund_id' for update;
    if not found then
      v_out := jsonb_build_object('result', 'unknown_refund');
    elsif v_refund.status <> 'pending' then
      v_out := jsonb_build_object('result', 'refund_already_' || v_refund.status, 'refund_id', v_refund.id);
    elsif v_payload ->> 'refund_status' = 'succeeded' then
      perform rentals.refund_succeed(v_refund.id, null);
      v_out := jsonb_build_object('result', 'refund_succeeded', 'refund_id', v_refund.id, 'payment_id', v_refund.payment_id);
    elsif v_payload ->> 'refund_status' = 'failed' then
      perform rentals.refund_fail(v_refund.id, 'The gateway reported that the refund failed');
      v_out := jsonb_build_object('result', 'refund_failed', 'refund_id', v_refund.id, 'payment_id', v_refund.payment_id);
    else
      v_out := jsonb_build_object('result', 'ignored');
    end if;
  else
    v_out := jsonb_build_object('result', 'ignored');
  end if;

  update rentals.webhook_events e
  set processed_at = now(), result = left(v_out ->> 'result', 100)
  where e.id = v_event;
  return v_out;
end
$$;

revoke all on function rentals.webhook_record(text, text, text, jsonb) from public, anon, authenticated;
grant execute on function rentals.webhook_record(text, text, text, jsonb) to app_rentals;

-- ---------------------------------------------------------------------------
-- Row Level Security
--
-- orders, order_items
--   the payer     : read their own
--   staff, admin  : read all
-- refunds
--   the payer of the payment, or the tenant of its lease : read their own
--   staff, admin                                          : read all
-- webhook_events
--   staff, admin  : read all (ids and results only; no personal data)
-- caretaker, employee, visitors: nothing.
-- Nobody writes any of them directly: the functions above are the only way.
-- ---------------------------------------------------------------------------

alter table rentals.orders enable row level security;

revoke all on rentals.orders from public, anon, authenticated;
grant select on rentals.orders to authenticated;
grant select, insert, update on rentals.orders to app_rentals;

drop policy if exists orders_select_office on rentals.orders;
create policy orders_select_office on rentals.orders
  for select to authenticated
  using ((select rentals.is_staff()));

drop policy if exists orders_select_own on rentals.orders;
create policy orders_select_own on rentals.orders
  for select to authenticated
  using (payer_id = (select auth.uid()));

-- True when the signed-in person is the payer of the order.
create or replace function rentals.is_own_order(p_order_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from rentals.orders o where o.id = p_order_id and o.payer_id = (select auth.uid()))
$$;

revoke all on function rentals.is_own_order(uuid) from public, anon;
grant execute on function rentals.is_own_order(uuid) to authenticated, app_rentals;

alter table rentals.order_items enable row level security;

revoke all on rentals.order_items from public, anon, authenticated;
grant select on rentals.order_items to authenticated;
grant select, insert on rentals.order_items to app_rentals;

drop policy if exists order_items_select_office on rentals.order_items;
create policy order_items_select_office on rentals.order_items
  for select to authenticated
  using ((select rentals.is_staff()));

drop policy if exists order_items_select_own on rentals.order_items;
create policy order_items_select_own on rentals.order_items
  for select to authenticated
  using (rentals.is_own_order(order_id));

alter table rentals.refunds enable row level security;

revoke all on rentals.refunds from public, anon, authenticated;
grant select on rentals.refunds to authenticated;
grant select, insert, update on rentals.refunds to app_rentals;

drop policy if exists refunds_select_office on rentals.refunds;
create policy refunds_select_office on rentals.refunds
  for select to authenticated
  using ((select rentals.is_staff()));

drop policy if exists refunds_select_own on rentals.refunds;
create policy refunds_select_own on rentals.refunds
  for select to authenticated
  using (rentals.is_own_payment(payment_id));

alter table rentals.webhook_events enable row level security;

revoke all on rentals.webhook_events from public, anon, authenticated;
grant select on rentals.webhook_events to authenticated;
grant select, insert, update on rentals.webhook_events to app_rentals;

drop policy if exists webhook_events_select_office on rentals.webhook_events;
create policy webhook_events_select_office on rentals.webhook_events
  for select to authenticated
  using ((select rentals.is_staff()));
