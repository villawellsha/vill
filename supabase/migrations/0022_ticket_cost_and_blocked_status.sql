-- Triple R Rentals · closes two gaps left by build steps 16 and 17, before
-- the HR steps begin.
--
--   1. The cost of a maintenance ticket was hidden from a caretaker by the
--      screens only: the row policy let a caretaker read the whole row,
--      `cost_centavos` included. SPEC §4: a caretaker has no money screens,
--      and the database is what refuses. From here on nobody reads the cost
--      column from the table: signed-in people are granted every other
--      column, and office staff read costs through rentals.ticket_costs().
--   2. Rule 10: a vacant place with an open blocking ticket is in
--      `maintenance`. Staff could still set it to Available by hand
--      (rule 5). set_status() now refuses that while a blocking ticket is open.
--
-- Nothing committed earlier is edited: both are changes made here.

-- ---------------------------------------------------------------------------
-- 1. The cost of a ticket
-- ---------------------------------------------------------------------------

revoke select on rentals.maintenance_tickets from authenticated;
grant select (
  id, number, property_id, unit_id, bed_id, asset_id, lease_id, reported_by, title, description, status,
  is_blocking, resolution_note, photos, started_at, started_by, closed_at, closed_by, created_at, updated_at
) on rentals.maintenance_tickets to authenticated;

-- The costs of tickets, for office staff only. Anyone else gets no row.
-- `p_ticket_ids` null means every ticket that has a cost.
create or replace function rentals.ticket_costs(p_ticket_ids uuid[] default null)
returns table (ticket_id uuid, cost_centavos bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select t.id, t.cost_centavos
  from rentals.maintenance_tickets t
  where (select rentals.is_staff())
    and t.cost_centavos is not null
    and (p_ticket_ids is null or t.id = any (p_ticket_ids))
$$;

revoke all on function rentals.ticket_costs(uuid[]) from public, anon;
grant execute on function rentals.ticket_costs(uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Rule 10 and rule 5: not Available by hand while a blocking ticket is open
--    (replaces the function of 0009; only the marked check is new)
-- ---------------------------------------------------------------------------

create or replace function rentals.set_status(p_unit_id uuid, p_bed_id uuid, p_status text, p_reason text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_old text;
  v_rent_mode text;
begin
  if (select auth.uid()) is null or not (select rentals.is_staff()) then
    raise exception 'Only office staff can set a status.' using errcode = '42501';
  end if;
  if num_nonnulls(p_unit_id, p_bed_id) <> 1 then
    raise exception 'Choose one unit or one bed.' using errcode = '22023';
  end if;
  -- Rule 3
  if p_status in ('occupied', 'reserved') then
    raise exception 'Occupied is set only by an active lease, and Reserved only by a reservation. Neither is set by hand.'
      using errcode = 'P0001';
  end if;
  -- Rule 5
  if p_status is null or p_status not in ('draft', 'available', 'maintenance', 'inactive') then
    raise exception 'By hand, a status can be set to Draft, Available, Maintenance or Inactive only.' using errcode = 'P0001';
  end if;
  if char_length(v_reason) < 3 then
    raise exception 'Give a reason for the change.' using errcode = 'P0001';
  end if;
  if char_length(v_reason) > 500 then
    raise exception 'Keep the reason to 500 characters or fewer.' using errcode = 'P0001';
  end if;

  if p_unit_id is not null then
    select u.status, u.rent_mode into v_old, v_rent_mode from rentals.units u where u.id = p_unit_id for update;
  else
    select b.status into v_old from rentals.beds b where b.id = p_bed_id for update;
  end if;
  if v_old is null then
    raise exception 'That unit or bed does not exist.' using errcode = 'P0002';
  end if;
  -- Rule 6
  if v_rent_mode = 'by_bed' then
    raise exception 'This unit is rented by the bed: its status follows its beds. Set the status of a bed instead.'
      using errcode = 'P0001';
  end if;
  if exists (
    select 1 from rentals.leases l
    where l.status = 'active' and ((p_unit_id is not null and l.unit_id = p_unit_id) or (p_bed_id is not null and l.bed_id = p_bed_id))
  ) then
    raise exception 'There is an active lease on it, so its status cannot be set by hand.' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from rentals.reservations r
    where r.status in ('pending_payment', 'active')
      and ((p_unit_id is not null and r.unit_id = p_unit_id) or (p_bed_id is not null and r.bed_id = p_bed_id))
  ) then
    raise exception 'There is a live hold on it, so its status cannot be set by hand.' using errcode = 'P0001';
  end if;
  if v_old = p_status then
    raise exception 'It already has that status.' using errcode = 'P0001';
  end if;
  -- Rule 10: a place with an open blocking ticket is not rentable. It becomes
  -- Available when the last blocking ticket closes, never by hand before that.
  if p_status = 'available' and rentals.has_blocking_ticket(p_unit_id, p_bed_id) then
    raise exception 'A blocking maintenance ticket is open on it. Resolve the ticket, or switch off its blocking flag, and it becomes Available by itself.'
      using errcode = 'P0001';
  end if;

  perform rentals.status_apply(p_unit_id, p_bed_id, p_status, 'manual', v_reason);
  perform rentals.audit_write(
    case when p_unit_id is not null then 'unit.status_set' else 'bed.status_set' end,
    case when p_unit_id is not null then 'units' else 'beds' end,
    coalesce(p_unit_id, p_bed_id)::text,
    jsonb_build_object('status', v_old),
    jsonb_build_object('status', p_status),
    v_reason
  );
  return p_status;
end
$$;

revoke all on function rentals.set_status(uuid, uuid, text, text) from public, anon;
grant execute on function rentals.set_status(uuid, uuid, text, text) to authenticated;
