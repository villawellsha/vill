-- Triple R Rentals · build step 11 · proofs of payment.
--
--   rule 30  a tenant uploads a proof of an offline payment; it stays
--            `pending_review` until office staff approve or reject it
--   rule 33  approving confirms the payment (rule 37 applies it, rule 38
--            gives it a receipt, rule 41 writes the ledger); rejecting needs
--            a reason and leaves the charge unpaid
--   §7       a rate limit on proof upload
--
-- The file itself is in the private bucket under the tenant's own folder
-- ("<user id>/proofs/<random id>.<ext>"), which the storage policies of
-- 0007 already allow that person to add and read, and office staff to read.
-- Nothing in storage changes here.
--
-- A tenant states the amount they sent: it is a claim about money that moved
-- outside this system, and nothing is counted until staff have compared it
-- with the proof and approved it.

-- One file is the proof of one payment.
create unique index if not exists payments_proof_path_unique on rentals.payments (proof_path)
  where proof_path is not null;

create index if not exists payments_pending_idx on rentals.payments (created_at)
  where status = 'pending_review';

-- A tenant sends a proof for their own lease.
create or replace function rentals.submit_payment_proof(
  p_lease_id uuid,
  p_amount_centavos bigint,
  p_method text,
  p_paid_on date,
  p_reference text,
  p_proof_path text,
  p_charge_ids uuid[] default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
  v_lease rentals.leases%rowtype;
  v_today date := rentals.manila_today();
  v_owed bigint;
  v_id uuid;
begin
  if v_me is null then
    raise exception 'Sign in to send a proof of payment.' using errcode = '42501';
  end if;
  select * into v_lease from rentals.leases l where l.id = p_lease_id;
  if not found or v_lease.tenant_id is distinct from (select rentals.my_tenant_id()) then
    -- The same answer whether the lease is missing or someone else's.
    raise exception 'That lease could not be found.' using errcode = 'P0002';
  end if;
  if v_lease.status not in ('active', 'ended') then
    raise exception 'A payment can be sent for an active or ended lease.' using errcode = 'P0001';
  end if;
  if p_method is null or p_method not in ('bank', 'ewallet') then
    raise exception 'Choose bank transfer or e-wallet. Cash is paid at our office, which records it for you.' using errcode = '22023';
  end if;
  if p_amount_centavos is null or p_amount_centavos <= 0 then
    raise exception 'Enter the amount you sent.' using errcode = 'P0001';
  end if;
  if p_paid_on is null then
    raise exception 'Enter the date you sent it.' using errcode = 'P0001';
  end if;
  if p_paid_on > v_today then
    raise exception 'The date you sent it cannot be in the future.' using errcode = 'P0001';
  end if;
  if char_length(coalesce(p_reference, '')) > 100 then
    raise exception 'The reference number is too long.' using errcode = 'P0001';
  end if;
  if p_proof_path is null
     or p_proof_path !~ '^[0-9a-f-]{36}/proofs/[0-9a-f-]{36}\.(jpg|png|webp|pdf)$'
     or left(p_proof_path, 36) <> v_me::text then
    raise exception 'Attach a photo or screenshot of the transfer.' using errcode = 'P0001';
  end if;
  if exists (select 1 from rentals.payments p where p.proof_path = p_proof_path) then
    raise exception 'That file was already sent as a proof. Attach the file for this payment.' using errcode = 'P0001';
  end if;
  if p_charge_ids is not null and exists (
    select 1 from unnest(p_charge_ids) as wanted(id)
    where not exists (
      select 1 from rentals.charges c
      where c.id = wanted.id and c.lease_id = p_lease_id and c.status in ('unpaid', 'partial')
    )
  ) then
    raise exception 'One of the charges you ticked is not open on this lease. Reload the page and try again.' using errcode = 'P0001';
  end if;

  -- SPEC §7: rate limit. Five proofs an hour from one person, and no more
  -- than ten waiting for review on one lease.
  if (select count(*) from rentals.payments p
      where p.created_by = v_me and p.proof_path is not null and p.created_at > now() - interval '1 hour') >= 5 then
    raise exception 'You have sent several proofs in the last hour. Please wait an hour before sending another.' using errcode = 'P0001';
  end if;
  if (select count(*) from rentals.payments p where p.lease_id = p_lease_id and p.status = 'pending_review') >= 10 then
    raise exception 'Several proofs are already waiting for our staff. Please wait until they are reviewed.' using errcode = 'P0001';
  end if;

  v_owed := rentals.lease_outstanding(p_lease_id);
  if v_owed <= 0 then
    raise exception 'Nothing is owed on this lease.' using errcode = 'P0001';
  end if;
  if p_amount_centavos > v_owed then
    raise exception 'That is more than what you owe (%). Check the amount.',
      '₱' || trim(to_char(v_owed / 100.0, 'FM999,999,999,990.00'))
      using errcode = 'P0001';
  end if;

  insert into rentals.payments (
    lease_id, payer_id, method, amount_centavos, status, target_charge_ids, paid_on, reference, proof_path, created_by
  )
  values (
    p_lease_id, v_me, p_method, p_amount_centavos, 'pending_review', coalesce(p_charge_ids, '{}'), p_paid_on,
    btrim(coalesce(p_reference, '')), p_proof_path, v_me
  )
  returning id into v_id;
  return v_id;
end
$$;

revoke all on function rentals.submit_payment_proof(uuid, bigint, text, date, text, text, uuid[]) from public, anon;
grant execute on function rentals.submit_payment_proof(uuid, bigint, text, date, text, text, uuid[]) to authenticated;

-- Rule 33: approving a proof confirms the payment.
create or replace function rentals.approve_payment_proof(p_payment_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment rentals.payments%rowtype;
  v_previous text := coalesce(current_setting('rentals.payment_rule', true), '');
begin
  if (select auth.uid()) is null or not (select rentals.is_staff()) then
    raise exception 'Only office staff can review a proof of payment.' using errcode = '42501';
  end if;
  select * into v_payment from rentals.payments p where p.id = p_payment_id for update;
  if not found then
    raise exception 'That payment could not be found.' using errcode = 'P0002';
  end if;
  if v_payment.status <> 'pending_review' then
    raise exception 'This proof was already reviewed.' using errcode = 'P0001';
  end if;
  perform set_config('rentals.payment_rule', 'on', true);
  update rentals.payments p
  set reviewed_by = (select auth.uid()), reviewed_at = now(), received_by = (select auth.uid())
  where p.id = p_payment_id;
  perform set_config('rentals.payment_rule', v_previous, true);
  perform rentals.payment_confirm(p_payment_id);
  perform rentals.audit_write(
    'payment.proof_approved', 'payments', p_payment_id::text, null,
    jsonb_build_object('amount_centavos', v_payment.amount_centavos, 'method', v_payment.method)
  );
end
$$;

revoke all on function rentals.approve_payment_proof(uuid) from public, anon;
grant execute on function rentals.approve_payment_proof(uuid) to authenticated;

-- Rule 33: rejecting needs a reason. Nothing is applied; the charge stays as it was.
create or replace function rentals.reject_payment_proof(p_payment_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment rentals.payments%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_previous text := coalesce(current_setting('rentals.payment_rule', true), '');
begin
  if (select auth.uid()) is null or not (select rentals.is_staff()) then
    raise exception 'Only office staff can review a proof of payment.' using errcode = '42501';
  end if;
  if char_length(v_reason) < 3 then
    raise exception 'Give a reason. The tenant is shown it.' using errcode = 'P0001';
  end if;
  if char_length(v_reason) > 1000 then
    raise exception 'The reason is too long.' using errcode = 'P0001';
  end if;
  select * into v_payment from rentals.payments p where p.id = p_payment_id for update;
  if not found then
    raise exception 'That payment could not be found.' using errcode = 'P0002';
  end if;
  if v_payment.status <> 'pending_review' then
    raise exception 'This proof was already reviewed.' using errcode = 'P0001';
  end if;
  perform set_config('rentals.payment_rule', 'on', true);
  update rentals.payments p
  set status = 'rejected', rejected_reason = v_reason, reviewed_by = (select auth.uid()), reviewed_at = now()
  where p.id = p_payment_id;
  perform set_config('rentals.payment_rule', v_previous, true);
  perform rentals.audit_write(
    'payment.proof_rejected', 'payments', p_payment_id::text, null,
    jsonb_build_object('amount_centavos', v_payment.amount_centavos, 'reason', v_reason)
  );
end
$$;

revoke all on function rentals.reject_payment_proof(uuid, text) from public, anon;
grant execute on function rentals.reject_payment_proof(uuid, text) to authenticated;
