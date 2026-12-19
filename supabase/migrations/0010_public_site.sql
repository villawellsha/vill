-- Triple R Rentals · build step 6 · what a visitor may read, the listing
-- views, search, the move-in cost breakdown (rule 44), favorites.
--
-- Rule 4: the public site shows a unit or bed only when it is published and
-- its status is `available`, or `notice` with an `available_from` date.
--
-- How that is enforced for a visitor (role `anon`):
--   * Row Level Security policies on properties, units, beds and unit_media
--     that pass only what rule 4 allows. A bed is shown only while its unit
--     is published too; a unit rented by the bed is shown while it is
--     published and has at least one bed on show; a property while it has
--     something on show; a photo while its unit or bed is on show.
--   * Column privileges: a visitor is granted only the columns a listing
--     page prints. Not the owner, not internal notes, not who edited what.
--   * `owners`, `status_log`, `leases`, `reservations`, `property_staff` and
--     the rest give a visitor nothing at all.
--
-- The public pages always read as `anon`, whoever is signed in, so everyone
-- sees the same listings. A signed-in tenant therefore gets no policy of
-- their own on these tables here.

-- ---------------------------------------------------------------------------
-- Rule 4 as one expression, and the lookups the policies need.
-- ---------------------------------------------------------------------------

create or replace function rentals.is_listed(p_published boolean, p_status text, p_available_from date)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    p_published and (p_status = 'available' or (p_status = 'notice' and p_available_from is not null)),
    false
  )
$$;

-- The lookups are security definer so that a policy on one table can ask
-- about another without needing that table's policy first. Each answers a
-- yes or no about one id and nothing else.
create or replace function rentals.unit_is_published(p_unit_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select u.published from rentals.units u where u.id = p_unit_id), false)
$$;

create or replace function rentals.unit_has_listed_bed(p_unit_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from rentals.beds b
    where b.unit_id = p_unit_id and rentals.is_listed(b.published, b.status, b.available_from)
  )
$$;

create or replace function rentals.unit_is_listed(p_unit_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from rentals.units u
    where u.id = p_unit_id and u.published
      and (
        (u.rent_mode = 'whole' and rentals.is_listed(u.published, u.status, u.available_from))
        or (u.rent_mode = 'by_bed' and rentals.unit_has_listed_bed(u.id))
      )
  )
$$;

create or replace function rentals.bed_is_listed(p_bed_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from rentals.beds b
    join rentals.units u on u.id = b.unit_id
    where b.id = p_bed_id and u.published and u.rent_mode = 'by_bed'
      and rentals.is_listed(b.published, b.status, b.available_from)
  )
$$;

create or replace function rentals.property_is_listed(p_property_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from rentals.units u
    where u.property_id = p_property_id and rentals.unit_is_listed(u.id)
  )
$$;

revoke all on function rentals.is_listed(boolean, text, date) from public;
revoke all on function rentals.unit_is_published(uuid) from public;
revoke all on function rentals.unit_has_listed_bed(uuid) from public;
revoke all on function rentals.unit_is_listed(uuid) from public;
revoke all on function rentals.bed_is_listed(uuid) from public;
revoke all on function rentals.property_is_listed(uuid) from public;
grant execute on function rentals.is_listed(boolean, text, date) to anon, authenticated, app_rentals;
grant execute on function rentals.unit_is_published(uuid) to anon, authenticated, app_rentals;
grant execute on function rentals.unit_has_listed_bed(uuid) to anon, authenticated, app_rentals;
grant execute on function rentals.unit_is_listed(uuid) to anon, authenticated, app_rentals;
grant execute on function rentals.bed_is_listed(uuid) to anon, authenticated, app_rentals;
grant execute on function rentals.property_is_listed(uuid) to anon, authenticated, app_rentals;

-- ---------------------------------------------------------------------------
-- Visitor: columns
-- ---------------------------------------------------------------------------

grant select (id, name, kind, address, area, area_slug, latitude, longitude, house_rules)
  on rentals.properties to anon;

grant select (
  id, property_id, name, type, rent_mode, floor_area_sqm, capacity, description, inclusions,
  monthly_rent_centavos, deposit_months, advance_months, holding_fee_centavos, bookable_online,
  status, available_from, published
) on rentals.units to anon;

grant select (
  id, unit_id, label, monthly_rent_centavos, deposit_months, advance_months, holding_fee_centavos,
  bookable_online, status, available_from, published
) on rentals.beds to anon;

grant select (id, unit_id, bed_id, path, thumb_path, caption, sort_order, is_cover)
  on rentals.unit_media to anon;

-- ---------------------------------------------------------------------------
-- Visitor: rows (rule 4)
-- ---------------------------------------------------------------------------

drop policy if exists units_select_visitor on rentals.units;
create policy units_select_visitor on rentals.units
  for select to anon
  using (
    published
    and (
      (rent_mode = 'whole' and rentals.is_listed(published, status, available_from))
      or (rent_mode = 'by_bed' and rentals.unit_has_listed_bed(id))
    )
  );

drop policy if exists beds_select_visitor on rentals.beds;
create policy beds_select_visitor on rentals.beds
  for select to anon
  using (rentals.is_listed(published, status, available_from) and rentals.unit_is_published(unit_id));

drop policy if exists unit_media_select_visitor on rentals.unit_media;
create policy unit_media_select_visitor on rentals.unit_media
  for select to anon
  using (
    case when unit_id is not null then rentals.unit_is_listed(unit_id) else rentals.bed_is_listed(bed_id) end
  );

drop policy if exists properties_select_visitor on rentals.properties;
create policy properties_select_visitor on rentals.properties
  for select to anon
  using (rentals.property_is_listed(id));

-- ---------------------------------------------------------------------------
-- listings: one row per thing a visitor can rent — a unit rented whole, or a
-- bed. It runs with the reader's own rights (security_invoker), so the
-- policies above apply, and it repeats rule 4 in its own WHERE so that it
-- means "public listings" for every reader.
--
-- category is what the search form calls "type": house (houses, apartments
-- and rooms rented whole), commercial, bed.
-- ---------------------------------------------------------------------------

create or replace view rentals.listings
with (security_invoker = true)
as
select
  u.id as listing_id,
  'unit'::text as kind,
  u.id as unit_id,
  null::uuid as bed_id,
  u.property_id,
  u.name as title,
  u.type as unit_type,
  case when u.type = 'commercial' then 'commercial' else 'house' end as category,
  p.name as property_name,
  p.area,
  p.area_slug,
  p.address,
  p.latitude,
  p.longitude,
  p.house_rules,
  u.description,
  u.inclusions,
  u.floor_area_sqm,
  u.capacity,
  u.monthly_rent_centavos,
  u.deposit_months,
  u.advance_months,
  u.holding_fee_centavos,
  -- Rule 42: can be booked online only when available, marked bookable, with a fee above zero.
  (u.status = 'available' and u.bookable_online and u.holding_fee_centavos > 0) as books_online,
  u.status,
  u.available_from,
  (
    select coalesce(m.thumb_path, m.path) from rentals.unit_media m
    where m.unit_id = u.id
    order by m.is_cover desc, m.sort_order, m.id
    limit 1
  ) as cover_path
from rentals.units u
join rentals.properties p on p.id = u.property_id
where u.rent_mode = 'whole'
  and rentals.is_listed(u.published, u.status, u.available_from)
union all
select
  b.id,
  'bed'::text,
  u.id,
  b.id,
  u.property_id,
  u.name || ' · ' || b.label,
  u.type,
  'bed'::text,
  p.name,
  p.area,
  p.area_slug,
  p.address,
  p.latitude,
  p.longitude,
  p.house_rules,
  u.description,
  u.inclusions,
  u.floor_area_sqm,
  u.capacity,
  b.monthly_rent_centavos,
  b.deposit_months,
  b.advance_months,
  b.holding_fee_centavos,
  (b.status = 'available' and b.bookable_online and b.holding_fee_centavos > 0),
  b.status,
  b.available_from,
  coalesce(
    (
      select coalesce(m.thumb_path, m.path) from rentals.unit_media m
      where m.bed_id = b.id
      order by m.is_cover desc, m.sort_order, m.id
      limit 1
    ),
    (
      select coalesce(m.thumb_path, m.path) from rentals.unit_media m
      where m.unit_id = u.id
      order by m.is_cover desc, m.sort_order, m.id
      limit 1
    )
  )
from rentals.beds b
join rentals.units u on u.id = b.unit_id
join rentals.properties p on p.id = u.property_id
where u.rent_mode = 'by_bed'
  and u.published
  and rentals.is_listed(b.published, b.status, b.available_from);

-- The areas that have something on show, for the search form and the area pages.
create or replace view rentals.listing_areas
with (security_invoker = true)
as
select l.area_slug, min(l.area) as area, count(*)::integer as listing_count
from rentals.listings l
where l.area_slug <> ''
group by l.area_slug;

revoke all on rentals.listings from public, anon, authenticated;
revoke all on rentals.listing_areas from public, anon, authenticated;
grant select on rentals.listings to anon, app_rentals;
grant select on rentals.listing_areas to anon, app_rentals;

-- Search: area, type, price range, move-in date. Every argument is optional.
-- A place that is available now matches any move-in date; one on notice
-- matches when it is free on or before that date.
create or replace function rentals.search_listings(
  p_area_slug text default null,
  p_category text default null,
  p_min_centavos bigint default null,
  p_max_centavos bigint default null,
  p_move_in date default null
)
returns setof rentals.listings
language sql
stable
set search_path = ''
as $$
  select l.*
  from rentals.listings l
  where (p_area_slug is null or l.area_slug = p_area_slug)
    and (p_category is null or l.category = p_category)
    and (p_min_centavos is null or l.monthly_rent_centavos >= p_min_centavos)
    and (p_max_centavos is null or l.monthly_rent_centavos <= p_max_centavos)
    and (p_move_in is null or l.status = 'available' or l.available_from <= p_move_in)
  order by l.monthly_rent_centavos, l.title, l.listing_id
$$;

revoke all on function rentals.search_listings(text, text, bigint, bigint, date) from public;
grant execute on function rentals.search_listings(text, text, bigint, bigint, date) to anon, app_rentals;

-- ---------------------------------------------------------------------------
-- Rule 44: the move-in cost breakdown. One function does the arithmetic, for
-- the listing page now and for checkout later (build step 13), so the amount
-- charged can only ever equal the amount shown.
--
--   holding fee  : paid to reserve; credited to the first rent (rule 35)
--   deposit      : monthly rent × deposit months
--   advance      : monthly rent × advance months
--   first rent   : one month's rent
--   total        : deposit + advance + first rent
--   due at move-in : total − holding fee (the fee is part of the first rent,
--                    so it is never paid twice)
--
-- Whole centavos in, whole centavos out; nothing is divided, so nothing is rounded.
-- ---------------------------------------------------------------------------

create or replace function rentals.move_in_cost_breakdown(
  p_monthly_rent_centavos bigint,
  p_deposit_months integer,
  p_advance_months integer,
  p_holding_fee_centavos bigint
)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case
    when p_monthly_rent_centavos is null or p_monthly_rent_centavos < 0
      or coalesce(p_deposit_months, 0) < 0 or coalesce(p_advance_months, 0) < 0
      or coalesce(p_holding_fee_centavos, 0) < 0
      or coalesce(p_holding_fee_centavos, 0) > p_monthly_rent_centavos
    then null
    else jsonb_build_object(
      'monthly_rent_centavos', p_monthly_rent_centavos,
      'deposit_months', coalesce(p_deposit_months, 0),
      'advance_months', coalesce(p_advance_months, 0),
      'holding_fee_centavos', coalesce(p_holding_fee_centavos, 0),
      'deposit_centavos', p_monthly_rent_centavos * coalesce(p_deposit_months, 0),
      'advance_centavos', p_monthly_rent_centavos * coalesce(p_advance_months, 0),
      'first_rent_centavos', p_monthly_rent_centavos,
      'total_centavos', p_monthly_rent_centavos * (coalesce(p_deposit_months, 0) + coalesce(p_advance_months, 0) + 1),
      'due_at_move_in_centavos',
        p_monthly_rent_centavos * (coalesce(p_deposit_months, 0) + coalesce(p_advance_months, 0) + 1)
        - coalesce(p_holding_fee_centavos, 0)
    )
  end
$$;

-- The breakdown for one unit or one bed, from the terms stored on it
-- (rule 11). Runs with the caller's rights: a visitor gets it only for what
-- rule 4 lets them see, and null otherwise.
create or replace function rentals.move_in_cost(p_unit_id uuid, p_bed_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select case
    when num_nonnulls(p_unit_id, p_bed_id) <> 1 then null
    when p_unit_id is not null then (
      select rentals.move_in_cost_breakdown(u.monthly_rent_centavos, u.deposit_months, u.advance_months, u.holding_fee_centavos)
      from rentals.units u where u.id = p_unit_id and u.rent_mode = 'whole'
    )
    else (
      select rentals.move_in_cost_breakdown(b.monthly_rent_centavos, b.deposit_months, b.advance_months, b.holding_fee_centavos)
      from rentals.beds b where b.id = p_bed_id
    )
  end
$$;

revoke all on function rentals.move_in_cost_breakdown(bigint, integer, integer, bigint) from public;
revoke all on function rentals.move_in_cost(uuid, uuid) from public;
grant execute on function rentals.move_in_cost_breakdown(bigint, integer, integer, bigint) to anon, authenticated, app_rentals;
grant execute on function rentals.move_in_cost(uuid, uuid) to anon, authenticated, app_rentals;

-- ---------------------------------------------------------------------------
-- favorites: listings a signed-in person saved. Their own rows only.
-- ---------------------------------------------------------------------------

create table if not exists rentals.favorites (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null default auth.uid() references rentals.profiles (id) on delete cascade,
  unit_id uuid references rentals.units (id) on delete cascade,
  bed_id uuid references rentals.beds (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint favorites_one_target check (num_nonnulls(unit_id, bed_id) = 1)
);

create unique index if not exists favorites_profile_unit_unique on rentals.favorites (profile_id, unit_id) where unit_id is not null;
create unique index if not exists favorites_profile_bed_unique on rentals.favorites (profile_id, bed_id) where bed_id is not null;

alter table rentals.favorites enable row level security;

revoke all on rentals.favorites from public, anon, authenticated;
grant select, delete on rentals.favorites to authenticated;
grant insert (unit_id, bed_id) on rentals.favorites to authenticated;
grant select, insert, delete on rentals.favorites to app_rentals;

-- Every signed-in role: read, add and remove their own. Nobody reads anyone
-- else's, staff and admin included. Rows are never edited.
drop policy if exists favorites_select_own on rentals.favorites;
create policy favorites_select_own on rentals.favorites
  for select to authenticated
  using (profile_id = (select auth.uid()));

drop policy if exists favorites_insert_own on rentals.favorites;
create policy favorites_insert_own on rentals.favorites
  for insert to authenticated
  with check (profile_id = (select auth.uid()));

drop policy if exists favorites_delete_own on rentals.favorites;
create policy favorites_delete_own on rentals.favorites
  for delete to authenticated
  using (profile_id = (select auth.uid()));
