-- DEV ONLY — made-up sample inventory and demo data for a local database.
--
-- NEVER run this against the hosted project. Nothing in it is real: the
-- names, addresses, prices and map points are invented so that the screens
-- have something to show on a developer's machine. The product itself ships
-- with no business data; the owner enters the real properties in
-- /admin/inventory.
--
-- It refuses to run when the database looks hosted: when Supabase's own
-- roles exist, or when the server is reached at an address that is not this
-- machine. Everything is one block, so a refusal leaves nothing behind.
-- It also refuses to run twice.
--
-- Usage (local Postgres or PGlite with the migrations applied):
--   psql "$LOCAL_DATABASE_URL" -f scripts/dev-only-seed.sql

do $seed$
declare
  v_owner uuid;
  v_north uuid;
  v_south uuid;
  v_house uuid;
  v_apartment uuid;
  v_shop uuid;
  v_room uuid;
  v_bed uuid;
  v_draft uuid;
begin
  if exists (select 1 from pg_roles where rolname in ('supabase_admin', 'supabase_auth_admin', 'supabase_storage_admin', 'supabase_read_only_user')) then
    raise exception 'dev-only seed refused: this is a Supabase-hosted database (its system roles exist). Sample data never goes there.';
  end if;
  if inet_server_addr() is not null
     and not (inet_server_addr() << inet '127.0.0.0/8' or inet_server_addr() = inet '::1') then
    raise exception 'dev-only seed refused: the database is not on this machine (%).', inet_server_addr();
  end if;
  if exists (select 1 from rentals.properties where name like '%(sample)') then
    raise exception 'dev-only seed refused: sample data is already here.';
  end if;

  insert into rentals.owners (name, contact, notes)
  values ('Sample Owner (sample)', 'not a real contact', 'Made up by scripts/dev-only-seed.sql')
  returning id into v_owner;

  insert into rentals.properties (name, owner_id, kind, address, area, latitude, longitude, house_rules, internal_notes)
  values ('North Residences (sample)', v_owner, 'residential', '1 Sample Street', 'North Side', 14.6091, 121.0223,
          E'Quiet hours after 10 in the evening.\nNo smoking indoors.', 'Sample internal note.')
  returning id into v_north;

  -- No map point on purpose: its listings must show without a map.
  insert into rentals.properties (name, owner_id, kind, address, area, house_rules)
  values ('South Arcade (sample)', v_owner, 'commercial', '2 Sample Avenue', 'South Side', '')
  returning id into v_south;

  insert into rentals.units (property_id, code, name, type, floor_area_sqm, capacity, description, inclusions,
                             monthly_rent_centavos, deposit_months, advance_months, holding_fee_centavos, bookable_online)
  values (v_north, 'H-1', 'Two-bedroom house (sample)', 'house', 80, 5,
          'A made-up two-bedroom house with a small yard, used to try out the listing page.',
          E'Water\nOne parking slot', 1250000, 2, 1, 300000, true)
  returning id into v_house;

  insert into rentals.units (property_id, code, name, type, floor_area_sqm, capacity, description,
                             monthly_rent_centavos, deposit_months, advance_months)
  values (v_north, 'A-2', 'Studio apartment (sample)', 'apartment', 24, 2,
          'A made-up studio, on notice, to show a listing that is free from a later date.', 900000, 1, 1)
  returning id into v_apartment;

  insert into rentals.units (property_id, code, name, type, floor_area_sqm, description,
                             monthly_rent_centavos, deposit_months, advance_months)
  values (v_south, 'S-1', 'Corner shop space (sample)', 'commercial', 45,
          'A made-up ground-floor commercial space.', 4000000, 3, 2)
  returning id into v_shop;

  insert into rentals.units (property_id, code, name, type, rent_mode, capacity, description, inclusions)
  values (v_north, 'R-3', 'Shared room (sample)', 'room', 'by_bed', 4,
          'A made-up shared room with four beds, rented by the bed.', E'Wi-Fi\nLocker')
  returning id into v_room;

  insert into rentals.units (property_id, code, name, type, description, monthly_rent_centavos)
  values (v_north, 'A-9', 'Unfinished apartment (sample)', 'apartment', 'Still a draft: must never show on the public site.', 700000)
  returning id into v_draft;

  -- Photo rows only. The files do not exist; a local stand-in for storage may serve a placeholder.
  insert into rentals.unit_media (unit_id, path, thumb_path, caption, sort_order) values
    (v_house, '00000000-0000-4000-8000-0000000000a1/photos/00000000-0000-4000-8000-0000000000b1.jpg',
              '00000000-0000-4000-8000-0000000000a1/thumbs/00000000-0000-4000-8000-0000000000b1.jpg', 'Front (sample)', 1),
    (v_house, '00000000-0000-4000-8000-0000000000a1/photos/00000000-0000-4000-8000-0000000000b2.jpg',
              '00000000-0000-4000-8000-0000000000a1/thumbs/00000000-0000-4000-8000-0000000000b2.jpg', 'Living room (sample)', 2),
    (v_house, '00000000-0000-4000-8000-0000000000a1/photos/00000000-0000-4000-8000-0000000000b3.jpg',
              '00000000-0000-4000-8000-0000000000a1/thumbs/00000000-0000-4000-8000-0000000000b3.jpg', '', 3),
    (v_apartment, '00000000-0000-4000-8000-0000000000a2/photos/00000000-0000-4000-8000-0000000000b4.jpg',
              '00000000-0000-4000-8000-0000000000a2/thumbs/00000000-0000-4000-8000-0000000000b4.jpg', '', 1),
    (v_shop, '00000000-0000-4000-8000-0000000000a3/photos/00000000-0000-4000-8000-0000000000b5.jpg',
              '00000000-0000-4000-8000-0000000000a3/thumbs/00000000-0000-4000-8000-0000000000b5.jpg', '', 1),
    (v_room, '00000000-0000-4000-8000-0000000000a4/photos/00000000-0000-4000-8000-0000000000b6.jpg',
              '00000000-0000-4000-8000-0000000000a4/thumbs/00000000-0000-4000-8000-0000000000b6.jpg', 'The room (sample)', 1);

  -- Statuses go through the rule function, like every status change.
  perform rentals.status_apply(v_house, null, 'available', 'system', 'dev-only seed');
  perform rentals.status_apply(v_apartment, null, 'notice', 'system', 'dev-only seed', (current_date + 30));
  perform rentals.status_apply(v_shop, null, 'available', 'system', 'dev-only seed');
  update rentals.units set published = true where id in (v_house, v_apartment, v_shop, v_room);

  insert into rentals.beds (unit_id, code, label, monthly_rent_centavos, deposit_months, advance_months, holding_fee_centavos, bookable_online)
  values (v_room, '1', 'Lower bunk by the window', 450050, 1, 0, 100000, true)
  returning id into v_bed;
  perform rentals.status_apply(null, v_bed, 'available', 'system', 'dev-only seed');
  update rentals.beds set published = true where id = v_bed;

  insert into rentals.beds (unit_id, code, label, monthly_rent_centavos, deposit_months)
  values (v_room, '2', 'Upper bunk by the window', 420000, 1)
  returning id into v_bed;
  perform rentals.status_apply(null, v_bed, 'available', 'system', 'dev-only seed');
  update rentals.beds set published = true where id = v_bed;

  insert into rentals.beds (unit_id, code, label, monthly_rent_centavos, deposit_months)
  values (v_room, '3', 'Lower bunk by the door', 400000, 1)
  returning id into v_bed;
  perform rentals.status_apply(null, v_bed, 'maintenance', 'system', 'dev-only seed');

  insert into rentals.beds (unit_id, code, label, monthly_rent_centavos, deposit_months)
  values (v_room, '4', 'Upper bunk by the door', 400000, 1);

  -- Demo data for the later screens. No person is made up: there are no
  -- tenants, leases, payments or employees here, because each needs a login,
  -- and logins are made by signing up.

  -- Viewing times for the next few days (leads and viewings).
  insert into rentals.viewing_slots (property_id, starts_at, ends_at, capacity) values
    (v_north, date_trunc('day', now()) + interval '2 days 10 hours', date_trunc('day', now()) + interval '2 days 11 hours', 2),
    (v_north, date_trunc('day', now()) + interval '3 days 15 hours', date_trunc('day', now()) + interval '3 days 16 hours', 1),
    (v_south, date_trunc('day', now()) + interval '4 days 10 hours', date_trunc('day', now()) + interval '4 days 11 hours', 1);

  -- A cancellation policy in force, so that the sample places marked for online booking can be tried (rule 47).
  insert into rentals.cancellation_policies (name, tiers, active)
  values ('Flexible (sample)', '[{"min_days": 14, "refund_percent": 100}, {"min_days": 7, "refund_percent": 50}, {"min_days": 0, "refund_percent": 0}]'::jsonb, true);

  -- Things in the units (assets).
  insert into rentals.assets (unit_id, name, category, condition, notes) values
    (v_house, 'Refrigerator (sample)', 'Appliance', 'good', 'Made up by scripts/dev-only-seed.sql'),
    (v_house, 'Dining table (sample)', 'Furniture', 'fair', 'Made up by scripts/dev-only-seed.sql'),
    (v_room,  'Wall fan (sample)', 'Appliance', 'good', 'Made up by scripts/dev-only-seed.sql');

  -- No expense either: an expense is recorded only through its own screen, by a signed-in person.

  -- HR set-up: a shift, two leave types and a holiday. No employee is made up.
  insert into rentals.shifts (name, start_time, end_time, break_minutes) values ('Day shift (sample)', '08:00', '17:00', 60);
  insert into rentals.leave_types (name, yearly_allowance_days, is_paid, carries_over) values
    ('Vacation leave (sample)', 5, true, false),
    ('Unpaid leave (sample)', 0, false, false);
  insert into rentals.holidays (holiday_date, name, kind) values ((date_trunc('year', current_date) + interval '1 year')::date, 'New Year''s Day (sample)', 'regular');

  raise notice 'dev-only seed: sample inventory and demo data added.';
end
$seed$;
