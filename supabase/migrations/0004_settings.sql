-- Triple R Rentals · build step 3 · settings.
--
-- One row per key; the value is JSON. The keys and their types are fixed in
-- code (lib/settings) and seeded here with the defaults of SPEC §12.1.
-- No business fact is assumed: business details start empty.

create table if not exists rentals.settings (
  id uuid primary key default gen_random_uuid(),
  key text not null constraint settings_key_unique unique,
  value jsonb not null,
  is_public boolean not null default false,  -- readable by visitors (business details only)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid
);

drop trigger if exists settings_touch on rentals.settings;
create trigger settings_touch
  before update on rentals.settings
  for each row execute function rentals.touch_actor();

insert into rentals.settings (key, value, is_public) values
  ('order_expiry_minutes',        '30'::jsonb,        false),  -- unpaid checkout lifetime
  ('hold_days',                   '3'::jsonb,         false),  -- hold after the fee is paid
  ('grace_days',                  '5'::jsonb,         false),
  ('late_fee_kind',               '"percent"'::jsonb, false),  -- 'percent' or 'fixed'
  ('late_fee_percent',            '2'::jsonb,         false),  -- of the rent charge
  ('late_fee_fixed_centavos',     '0'::jsonb,         false),
  ('staff_refund_limit_centavos', '500000'::jsonb,    false),  -- ₱5,000
  ('business_name',               '""'::jsonb,        true),
  ('business_address',            '""'::jsonb,        true),
  ('business_contact',            '""'::jsonb,        true),
  ('business_email',              '""'::jsonb,        true),
  ('business_tax_details',        '""'::jsonb,        true)
on conflict (key) do nothing;

-- The admin settings screen calls this as the signed-in admin. All or nothing.
-- Only existing keys can be changed, a value keeps its JSON type, and numbers
-- cannot be negative; finer checks (ranges, choices) are in lib/settings.
-- Returns how many settings actually changed. Each change is one audit row.
create or replace function rentals.set_settings(p_values jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text;
  v_new jsonb;
  v_old jsonb;
  v_changed integer := 0;
begin
  if (select auth.uid()) is null or not (select rentals.is_admin()) then
    raise exception 'Only an admin can change settings.' using errcode = '42501';
  end if;
  if p_values is null or jsonb_typeof(p_values) <> 'object' then
    raise exception 'Settings must be sent as one object of key and value.' using errcode = '22023';
  end if;

  for v_key in select k from jsonb_object_keys(p_values) as k loop
    if not exists (select 1 from rentals.settings s where s.key = v_key) then
      raise exception 'Unknown setting: %', v_key using errcode = '22023';
    end if;
  end loop;

  for v_key, v_new in select e.key, e.value from jsonb_each(p_values) as e order by e.key loop
    select s.value into v_old from rentals.settings s where s.key = v_key for update;
    if jsonb_typeof(v_new) <> jsonb_typeof(v_old) then
      raise exception 'Setting % has the wrong type.', v_key using errcode = '22023';
    end if;
    if jsonb_typeof(v_new) = 'number' and (v_new #>> '{}')::numeric < 0 then
      raise exception 'Setting % cannot be negative.', v_key using errcode = '22023';
    end if;
    if jsonb_typeof(v_new) = 'string' and char_length(v_new #>> '{}') > 2000 then
      raise exception 'Setting % is too long.', v_key using errcode = '22023';
    end if;
    if v_new is distinct from v_old then
      update rentals.settings set value = v_new where key = v_key;
      perform rentals.audit_write(
        'settings.changed', 'settings', v_key,
        jsonb_build_object('value', v_old), jsonb_build_object('value', v_new)
      );
      v_changed := v_changed + 1;
    end if;
  end loop;

  return v_changed;
end
$$;

revoke all on function rentals.set_settings(jsonb) from public, anon;
grant execute on function rentals.set_settings(jsonb) to authenticated;

-- Row Level Security
--   visitor, tenant, employee, caretaker : read the public rows (business details)
--   staff, admin                         : read every row
--   admin                                : change values, through rentals.set_settings only
alter table rentals.settings enable row level security;

revoke all on rentals.settings from public, anon, authenticated;
grant select on rentals.settings to anon, authenticated;
grant select, insert, update on rentals.settings to app_rentals;

drop policy if exists settings_select_public on rentals.settings;
create policy settings_select_public on rentals.settings
  for select to anon, authenticated
  using (is_public);

drop policy if exists settings_select_office on rentals.settings;
create policy settings_select_office on rentals.settings
  for select to authenticated
  using ((select rentals.is_staff()));
