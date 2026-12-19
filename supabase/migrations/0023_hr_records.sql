-- Triple R Rentals · build step 18 · HR records: employees, private details,
-- compensation, documents, and what each hr_role may do.
-- SPEC §4 (hr_role), §5.7 (rules 53 to 56, 69), §6.4, §6.5, §7.
--
--   rule 53  an employee record exists on its own: it needs no login, and a
--            login needs no employee record
--   rule 54  linking a login to an employee record changes that login's role
--            from `tenant` to `employee`; an employee's property does not
--            change caretaker access (that is `property_staff` only)
--   rule 55  government ID numbers, birth date, home address and bank
--            details are in `employee_private`, readable only by `hr`,
--            `payroll` and the admin; never in a list or a log
--   rule 56  pay is a row in `compensation` with an effective date; a raise
--            is a new row; no row is edited or deleted
--   rule 69  reading or changing `employee_private` and a new compensation
--            row are written to `audit_log`
--
-- Who reads what (enforced here, not by the screens):
--   employees            hr, payroll, admin: every row. A supervisor: the
--                        people who report to them. An employee: their own row.
--   employee_private     nobody reads the table. hr, payroll and the admin
--                        read one person's row through
--                        read_employee_private(), which writes the audit row
--                        of rule 69. hr and the admin change it.
--   compensation         payroll and the admin only. Not hr, not the
--                        employee, not a supervisor, not office staff.
--   employee_documents   hr and the admin: every row. An employee: their own
--                        documents that hr marked as shared with them.
-- Office staff, caretakers and tenants read none of these.
--
-- What the audit log holds: that something was read, added or changed, by
-- whom, and for which employee. Never the values: no ID number, address,
-- bank detail or pay figure is written to audit_log (the names of the
-- changed fields are).
--
-- Choices made where the spec is silent (listed in the build report):
--   * A personal mobile number, personal email and emergency contact are
--     kept in `employee_private` too.
--   * Unlinking a login puts a role of `employee` back to `tenant`.
--   * A supervisor is another employee record; "reports to" is
--     `employees.supervisor_id`, and it counts only while the supervisor's
--     login holds hr_role `supervisor` (or is the admin).
--   * An employee record is never deleted: it is set inactive.
--   * Document files are not in the `rentals-private` bucket, where office
--     staff read every file (0007). They go in a bucket of their own,
--     `rentals-hr`, made by supabase/owner-sql/hr_documents_bucket.sql.
--     Until the owner runs that file, documents cannot be uploaded and the
--     screen says so.

-- ---------------------------------------------------------------------------
-- employees
-- ---------------------------------------------------------------------------

create table if not exists rentals.employees (
  id uuid primary key default gen_random_uuid(),
  employee_no text not null default '' constraint employees_no_length check (char_length(employee_no) <= 40),
  full_name text not null constraint employees_name_check check (char_length(btrim(full_name)) between 2 and 200),
  position text not null default '' constraint employees_position_length check (char_length(position) <= 120),
  -- Where the person works. Rule 54: this grants nothing; caretaker access is property_staff.
  property_id uuid references rentals.properties (id) on delete set null,
  supervisor_id uuid references rentals.employees (id) on delete set null,
  -- Rule 53: optional. Rule 54: set only by link_employee_login().
  profile_id uuid references rentals.profiles (id) on delete set null,
  hired_on date,
  ended_on date,
  status text not null default 'active' constraint employees_status_check check (status in ('active', 'inactive')),
  created_by uuid,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint employees_not_own_supervisor check (supervisor_id is null or supervisor_id <> id),
  constraint employees_dates_check check (ended_on is null or hired_on is null or ended_on >= hired_on)
);

create unique index if not exists employees_profile_unique on rentals.employees (profile_id) where profile_id is not null;
create unique index if not exists employees_no_unique on rentals.employees (lower(employee_no)) where employee_no <> '';
create index if not exists employees_supervisor_idx on rentals.employees (supervisor_id);

drop trigger if exists employees_touch on rentals.employees;
create trigger employees_touch
  before update on rentals.employees
  for each row execute function rentals.touch_actor();

-- ---------------------------------------------------------------------------
-- Who the caller is, for the policies of every HR table.
-- Each answers only about the caller. Security definer so that a policy can
-- use them without recursing into the policies of the tables they read.
-- ---------------------------------------------------------------------------

-- The caller's own employee record, or null (rule 53).
create or replace function rentals.my_employee_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select e.id from rentals.employees e where e.profile_id = (select auth.uid())
$$;

-- True when the caller is the supervisor this employee reports to.
create or replace function rentals.supervises(p_employee_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select rentals.has_hr_role('supervisor')), false) and exists (
    select 1 from rentals.employees e
    where e.id = p_employee_id and e.supervisor_id is not null and e.supervisor_id = (select rentals.my_employee_id())
  )
$$;

-- hr, payroll or the admin: the roles rule 55 names.
create or replace function rentals.is_hr_office()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select rentals.has_hr_role('hr')), false) or coalesce((select rentals.has_hr_role('payroll')), false)
$$;

-- Any HR role at all (supervisor included), or the admin.
create or replace function rentals.has_any_hr_role()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select p.role = 'admin' or p.hr_role <> 'none' from rentals.profiles p where p.id = (select auth.uid())),
    false
  )
$$;

-- May the caller see this employee's work records at all?
create or replace function rentals.can_see_employee(p_employee_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  -- Never null: a caller with no employee record of their own is a plain "no".
  select p_employee_id is not null and coalesce(
    (select rentals.is_hr_office())
    or p_employee_id = (select rentals.my_employee_id())
    or rentals.supervises(p_employee_id),
    false
  )
$$;

revoke all on function rentals.my_employee_id() from public, anon;
revoke all on function rentals.supervises(uuid) from public, anon;
revoke all on function rentals.is_hr_office() from public, anon;
revoke all on function rentals.has_any_hr_role() from public, anon;
revoke all on function rentals.can_see_employee(uuid) from public, anon;
grant execute on function rentals.my_employee_id() to authenticated;
grant execute on function rentals.supervises(uuid) to authenticated;
grant execute on function rentals.is_hr_office() to authenticated;
grant execute on function rentals.has_any_hr_role() to authenticated;
grant execute on function rentals.can_see_employee(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Rule 53: add or change an employee record. hr and the admin.
-- ---------------------------------------------------------------------------

create or replace function rentals.save_employee(
  p_employee_id uuid,
  p_employee_no text,
  p_full_name text,
  p_position text,
  p_property_id uuid,
  p_supervisor_id uuid,
  p_hired_on date,
  p_ended_on date,
  p_status text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_no text := btrim(coalesce(p_employee_no, ''));
  v_name text := btrim(coalesce(p_full_name, ''));
  v_position text := btrim(coalesce(p_position, ''));
  v_status text := coalesce(p_status, 'active');
  v_id uuid := p_employee_id;
  v_walk uuid := p_supervisor_id;
  v_steps integer := 0;
begin
  if v_uid is null or not (select rentals.has_hr_role('hr')) then
    raise exception 'Only HR changes employee records.' using errcode = '42501';
  end if;
  if char_length(v_name) < 2 or char_length(v_name) > 200 then
    raise exception 'Enter the person''s full name.' using errcode = 'P0001';
  end if;
  if char_length(v_no) > 40 or char_length(v_position) > 120 then
    raise exception 'Keep the employee number to 40 characters and the position to 120.' using errcode = 'P0001';
  end if;
  if v_status not in ('active', 'inactive') then
    raise exception 'Choose active or inactive.' using errcode = '22023';
  end if;
  if p_hired_on is not null and p_ended_on is not null and p_ended_on < p_hired_on then
    raise exception 'The last day cannot be before the first day.' using errcode = 'P0001';
  end if;
  if p_property_id is not null and not exists (select 1 from rentals.properties p where p.id = p_property_id) then
    raise exception 'That property was not found.' using errcode = 'P0002';
  end if;
  if v_no <> '' and exists (select 1 from rentals.employees e where lower(e.employee_no) = lower(v_no) and e.id is distinct from v_id) then
    raise exception 'Another employee already has that employee number.' using errcode = 'P0001';
  end if;
  if v_id is not null and not exists (select 1 from rentals.employees e where e.id = v_id) then
    raise exception 'That employee was not found.' using errcode = 'P0002';
  end if;
  if p_supervisor_id is not null then
    if p_supervisor_id = v_id then
      raise exception 'A person does not report to themselves.' using errcode = 'P0001';
    end if;
    if not exists (select 1 from rentals.employees e where e.id = p_supervisor_id) then
      raise exception 'That supervisor was not found.' using errcode = 'P0002';
    end if;
    -- No circle: walking up from the supervisor must never arrive at this employee.
    while v_walk is not null and v_steps < 50 loop
      if v_walk = v_id then
        raise exception 'That would make two people report to each other.' using errcode = 'P0001';
      end if;
      select e.supervisor_id into v_walk from rentals.employees e where e.id = v_walk;
      v_steps := v_steps + 1;
    end loop;
  end if;

  if v_id is null then
    insert into rentals.employees (employee_no, full_name, position, property_id, supervisor_id, hired_on, ended_on, status, created_by, updated_by)
    values (v_no, v_name, v_position, p_property_id, p_supervisor_id, p_hired_on, p_ended_on, v_status, v_uid, v_uid)
    returning id into v_id;
  else
    update rentals.employees e
    set employee_no = v_no, full_name = v_name, position = v_position, property_id = p_property_id,
        supervisor_id = p_supervisor_id, hired_on = p_hired_on, ended_on = p_ended_on, status = v_status
    where e.id = v_id;
  end if;
  return v_id;
end
$$;

revoke all on function rentals.save_employee(uuid, text, text, text, uuid, uuid, date, date, text) from public, anon;
grant execute on function rentals.save_employee(uuid, text, text, text, uuid, uuid, date, date, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Rule 54: link a login to an employee record, and take the link away.
-- ---------------------------------------------------------------------------

create or replace function rentals.link_employee_login(p_employee_id uuid, p_email text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_employee rentals.employees%rowtype;
  v_profile rentals.profiles%rowtype;
  v_matches integer;
begin
  if (select auth.uid()) is null or not (select rentals.has_hr_role('hr')) then
    raise exception 'Only HR links a login to an employee record.' using errcode = '42501';
  end if;
  select * into v_employee from rentals.employees e where e.id = p_employee_id for update;
  if not found then
    raise exception 'That employee was not found.' using errcode = 'P0002';
  end if;
  if v_employee.profile_id is not null then
    raise exception 'This employee already has a login. Remove that link first.' using errcode = 'P0001';
  end if;
  if v_email = '' or char_length(v_email) > 320 then
    raise exception 'Enter the email address the person signs in with.' using errcode = 'P0001';
  end if;
  select count(*) into v_matches from rentals.profiles p where lower(p.email) = v_email;
  if v_matches <> 1 then
    -- The same answer whether there is no such login or more than one: nothing about other people is given away.
    raise exception 'No login was found for that email address. The person must create an account on this site first.' using errcode = 'P0002';
  end if;
  select * into v_profile from rentals.profiles p where lower(p.email) = v_email for update;
  if exists (select 1 from rentals.employees e where e.profile_id = v_profile.id) then
    raise exception 'That login is already linked to another employee record.' using errcode = 'P0001';
  end if;

  update rentals.employees e set profile_id = v_profile.id where e.id = p_employee_id;
  if v_profile.role = 'tenant' then
    -- Written to audit_log by the trigger on profiles (0003).
    update rentals.profiles p set role = 'employee' where p.id = v_profile.id;
  end if;
  perform rentals.audit_write(
    'employee.login_linked', 'employees', p_employee_id::text,
    null, jsonb_build_object('profile_id', v_profile.id)
  );
end
$$;

create or replace function rentals.unlink_employee_login(p_employee_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_employee rentals.employees%rowtype;
begin
  if (select auth.uid()) is null or not (select rentals.has_hr_role('hr')) then
    raise exception 'Only HR removes the link between a login and an employee record.' using errcode = '42501';
  end if;
  select * into v_employee from rentals.employees e where e.id = p_employee_id for update;
  if not found then
    raise exception 'That employee was not found.' using errcode = 'P0002';
  end if;
  if v_employee.profile_id is null then
    raise exception 'This employee has no login linked.' using errcode = 'P0001';
  end if;
  update rentals.employees e set profile_id = null where e.id = p_employee_id;
  update rentals.profiles p set role = 'tenant' where p.id = v_employee.profile_id and p.role = 'employee';
  perform rentals.audit_write(
    'employee.login_unlinked', 'employees', p_employee_id::text,
    jsonb_build_object('profile_id', v_employee.profile_id), null
  );
end
$$;

-- The email of the login linked to an employee record, for the HR screen.
-- (HR does not read the profiles table: that is for office staff.)
create or replace function rentals.employee_login_email(p_employee_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select p.email
  from rentals.employees e
  join rentals.profiles p on p.id = e.profile_id
  where e.id = p_employee_id and (select rentals.has_hr_role('hr'))
$$;

revoke all on function rentals.link_employee_login(uuid, text) from public, anon;
revoke all on function rentals.unlink_employee_login(uuid) from public, anon;
revoke all on function rentals.employee_login_email(uuid) from public, anon;
grant execute on function rentals.link_employee_login(uuid, text) to authenticated;
grant execute on function rentals.unlink_employee_login(uuid) to authenticated;
grant execute on function rentals.employee_login_email(uuid) to authenticated;

-- Property names for the HR screens. A person with an HR role is not always
-- office staff, and the properties table is read by office staff only.
create or replace function rentals.hr_properties()
returns table (id uuid, name text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.name from rentals.properties p where (select rentals.has_any_hr_role()) order by p.name
$$;

-- The caller's own employee record, with the names an employee cannot read
-- from other tables (their property and their supervisor). Null without one.
create or replace function rentals.my_employee_record()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', e.id,
    'employee_no', e.employee_no,
    'full_name', e.full_name,
    'position', e.position,
    'property', (select p.name from rentals.properties p where p.id = e.property_id),
    'supervisor', (select s.full_name from rentals.employees s where s.id = e.supervisor_id),
    'hired_on', e.hired_on,
    'status', e.status
  )
  from rentals.employees e
  where e.profile_id = (select auth.uid())
$$;

revoke all on function rentals.hr_properties() from public, anon;
revoke all on function rentals.my_employee_record() from public, anon;
grant execute on function rentals.hr_properties() to authenticated;
grant execute on function rentals.my_employee_record() to authenticated;

-- ---------------------------------------------------------------------------
-- Rule 55: employee_private. No one reads or writes the table itself.
-- ---------------------------------------------------------------------------

create table if not exists rentals.employee_private (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references rentals.employees (id) on delete restrict,
  birth_date date,
  home_address text not null default '' constraint employee_private_address_length check (char_length(home_address) <= 500),
  mobile text not null default '' constraint employee_private_mobile_length check (char_length(mobile) <= 40),
  personal_email text not null default '' constraint employee_private_email_length check (char_length(personal_email) <= 320),
  emergency_contact text not null default '' constraint employee_private_emergency_length check (char_length(emergency_contact) <= 300),
  sss_no text not null default '' constraint employee_private_sss_length check (char_length(sss_no) <= 40),
  philhealth_no text not null default '' constraint employee_private_philhealth_length check (char_length(philhealth_no) <= 40),
  pagibig_no text not null default '' constraint employee_private_pagibig_length check (char_length(pagibig_no) <= 40),
  tin text not null default '' constraint employee_private_tin_length check (char_length(tin) <= 40),
  bank_name text not null default '' constraint employee_private_bank_name_length check (char_length(bank_name) <= 120),
  bank_account_name text not null default '' constraint employee_private_bank_account_name_length check (char_length(bank_account_name) <= 200),
  bank_account_no text not null default '' constraint employee_private_bank_account_no_length check (char_length(bank_account_no) <= 60),
  created_by uuid,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint employee_private_employee_unique unique (employee_id)
);

drop trigger if exists employee_private_touch on rentals.employee_private;
create trigger employee_private_touch
  before update on rentals.employee_private
  for each row execute function rentals.touch_actor();

-- Rule 55 and rule 69: one person's private details, for hr, payroll and the
-- admin. Every call is one audit row: who looked, at whom, when. No value.
create or replace function rentals.read_employee_private(p_employee_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row rentals.employee_private%rowtype;
begin
  if (select auth.uid()) is null or not (select rentals.is_hr_office()) then
    raise exception 'Private details are for HR and payroll only.' using errcode = '42501';
  end if;
  if not exists (select 1 from rentals.employees e where e.id = p_employee_id) then
    raise exception 'That employee was not found.' using errcode = 'P0002';
  end if;
  perform rentals.audit_write('employee_private.read', 'employee_private', p_employee_id::text, null, null);
  select * into v_row from rentals.employee_private x where x.employee_id = p_employee_id;
  return jsonb_build_object(
    'employee_id', p_employee_id,
    'birth_date', v_row.birth_date,
    'home_address', coalesce(v_row.home_address, ''),
    'mobile', coalesce(v_row.mobile, ''),
    'personal_email', coalesce(v_row.personal_email, ''),
    'emergency_contact', coalesce(v_row.emergency_contact, ''),
    'sss_no', coalesce(v_row.sss_no, ''),
    'philhealth_no', coalesce(v_row.philhealth_no, ''),
    'pagibig_no', coalesce(v_row.pagibig_no, ''),
    'tin', coalesce(v_row.tin, ''),
    'bank_name', coalesce(v_row.bank_name, ''),
    'bank_account_name', coalesce(v_row.bank_account_name, ''),
    'bank_account_no', coalesce(v_row.bank_account_no, ''),
    'updated_at', v_row.updated_at
  );
end
$$;

-- Rule 55 and rule 69: hr and the admin change them. `p_values` holds only
-- the fields being set. The audit row names the fields that changed, never
-- what they were or became.
create or replace function rentals.save_employee_private(p_employee_id uuid, p_values jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_old jsonb;
  v_key text;
  v_value text;
  v_limit integer;
  v_changed text[] := '{}';
  v_birth date;
  v_text_fields constant jsonb := jsonb_build_object(
    'home_address', 500, 'mobile', 40, 'personal_email', 320, 'emergency_contact', 300,
    'sss_no', 40, 'philhealth_no', 40, 'pagibig_no', 40, 'tin', 40,
    'bank_name', 120, 'bank_account_name', 200, 'bank_account_no', 60
  );
begin
  if v_uid is null or not (select rentals.has_hr_role('hr')) then
    raise exception 'Only HR changes private details.' using errcode = '42501';
  end if;
  if p_values is null or jsonb_typeof(p_values) <> 'object' then
    raise exception 'Nothing was sent to save.' using errcode = '22023';
  end if;
  if not exists (select 1 from rentals.employees e where e.id = p_employee_id) then
    raise exception 'That employee was not found.' using errcode = 'P0002';
  end if;
  for v_key in select k from jsonb_object_keys(p_values) as k loop
    if v_key <> 'birth_date' and not (v_text_fields ? v_key) then
      raise exception 'That is not a private detail this screen keeps.' using errcode = '22023';
    end if;
  end loop;

  insert into rentals.employee_private (employee_id, created_by, updated_by)
  values (p_employee_id, v_uid, v_uid)
  on conflict (employee_id) do nothing;
  select to_jsonb(x) into v_old from rentals.employee_private x where x.employee_id = p_employee_id for update;

  if p_values ? 'birth_date' then
    begin
      v_birth := nullif(btrim(coalesce(p_values ->> 'birth_date', '')), '')::date;
    exception when others then
      raise exception 'Enter the birth date as a date.' using errcode = 'P0001';
    end;
    if v_birth is not null and (v_birth > rentals.manila_today() or v_birth < date '1900-01-01') then
      raise exception 'Enter a birth date in the past.' using errcode = 'P0001';
    end if;
    if v_birth is distinct from (v_old ->> 'birth_date')::date then
      update rentals.employee_private x set birth_date = v_birth where x.employee_id = p_employee_id;
      v_changed := v_changed || 'birth_date'::text;
    end if;
  end if;

  for v_key, v_limit in select e.key, (e.value #>> '{}')::integer from jsonb_each(v_text_fields) as e order by e.key loop
    if p_values ? v_key then
      v_value := btrim(coalesce(p_values ->> v_key, ''));
      if char_length(v_value) > v_limit then
        raise exception 'One of the details is too long. Shorten it and save again.' using errcode = 'P0001';
      end if;
      if v_value is distinct from (v_old ->> v_key) then
        execute format('update rentals.employee_private set %I = $1 where employee_id = $2', v_key) using v_value, p_employee_id;
        v_changed := v_changed || v_key;
      end if;
    end if;
  end loop;

  if cardinality(v_changed) > 0 then
    perform rentals.audit_write(
      'employee_private.changed', 'employee_private', p_employee_id::text,
      null, jsonb_build_object('fields', to_jsonb(v_changed))
    );
  end if;
  return cardinality(v_changed);
end
$$;

revoke all on function rentals.read_employee_private(uuid) from public, anon;
revoke all on function rentals.save_employee_private(uuid, jsonb) from public, anon;
grant execute on function rentals.read_employee_private(uuid) to authenticated;
grant execute on function rentals.save_employee_private(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Rule 56: compensation. Rows are added, never edited or deleted.
-- ---------------------------------------------------------------------------

create table if not exists rentals.compensation (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references rentals.employees (id) on delete restrict,
  effective_date date not null,
  pay_type text not null constraint compensation_pay_type_check check (pay_type in ('monthly', 'daily', 'hourly')),
  rate_centavos bigint not null constraint compensation_rate_check check (rate_centavos > 0 and rate_centavos <= 100000000000),
  note text not null default '' constraint compensation_note_length check (char_length(note) <= 300),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()  -- by convention; never changes
);

create index if not exists compensation_employee_idx on rentals.compensation (employee_id, effective_date desc, created_at desc);

drop trigger if exists compensation_append_only on rentals.compensation;
create trigger compensation_append_only
  before update or delete on rentals.compensation
  for each row execute function rentals.refuse_change();

drop trigger if exists compensation_no_truncate on rentals.compensation;
create trigger compensation_no_truncate
  before truncate on rentals.compensation
  for each statement execute function rentals.refuse_change();

-- A new pay row: payroll and the admin. The audit row says for whom and from
-- which date, never how much.
create or replace function rentals.add_compensation(
  p_employee_id uuid,
  p_effective_date date,
  p_pay_type text,
  p_rate_centavos bigint,
  p_note text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_note text := btrim(coalesce(p_note, ''));
  v_id uuid;
begin
  if v_uid is null or not (select rentals.has_hr_role('payroll')) then
    raise exception 'Only payroll enters pay.' using errcode = '42501';
  end if;
  if not exists (select 1 from rentals.employees e where e.id = p_employee_id) then
    raise exception 'That employee was not found.' using errcode = 'P0002';
  end if;
  if p_effective_date is null then
    raise exception 'Enter the date this pay starts.' using errcode = 'P0001';
  end if;
  if p_pay_type is null or p_pay_type not in ('monthly', 'daily', 'hourly') then
    raise exception 'Choose whether the pay is per month, per day or per hour.' using errcode = '22023';
  end if;
  if p_rate_centavos is null or p_rate_centavos <= 0 or p_rate_centavos > 100000000000 then
    raise exception 'Enter the amount.' using errcode = 'P0001';
  end if;
  if char_length(v_note) > 300 then
    raise exception 'Keep the note to 300 characters or fewer.' using errcode = 'P0001';
  end if;
  insert into rentals.compensation (employee_id, effective_date, pay_type, rate_centavos, note, created_by)
  values (p_employee_id, p_effective_date, p_pay_type, p_rate_centavos, v_note, v_uid)
  returning id into v_id;
  perform rentals.audit_write(
    'compensation.added', 'compensation', v_id::text,
    null, jsonb_build_object('employee_id', p_employee_id, 'effective_date', p_effective_date)
  );
  return v_id;
end
$$;

revoke all on function rentals.add_compensation(uuid, date, text, bigint, text) from public, anon;
grant execute on function rentals.add_compensation(uuid, date, text, bigint, text) to authenticated;

-- ---------------------------------------------------------------------------
-- employee_documents. The files are in the bucket `rentals-hr`
-- (supabase/owner-sql/hr_documents_bucket.sql), named
-- "<employee id>/<new random id>.<ext>".
-- ---------------------------------------------------------------------------

create table if not exists rentals.employee_documents (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references rentals.employees (id) on delete restrict,
  title text not null constraint employee_documents_title_check check (char_length(btrim(title)) between 2 and 200),
  kind text not null default 'other'
    constraint employee_documents_kind_check check (kind in ('contract', 'id', 'certificate', 'memo', 'other')),
  file_path text not null
    constraint employee_documents_path_check check (file_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|png|webp|pdf)$'),
  -- When true, the employee sees it under "My documents".
  shared_with_employee boolean not null default true,
  uploaded_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint employee_documents_path_unique unique (file_path),
  constraint employee_documents_path_owner check (left(file_path, 36) = employee_id::text)
);

create index if not exists employee_documents_employee_idx on rentals.employee_documents (employee_id, created_at desc);

drop trigger if exists employee_documents_touch on rentals.employee_documents;
create trigger employee_documents_touch
  before update on rentals.employee_documents
  for each row execute function rentals.touch();

create or replace function rentals.add_employee_document(
  p_employee_id uuid,
  p_title text,
  p_kind text,
  p_file_path text,
  p_shared boolean default true
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_title text := btrim(coalesce(p_title, ''));
  v_id uuid;
begin
  if v_uid is null or not (select rentals.has_hr_role('hr')) then
    raise exception 'Only HR adds employee documents.' using errcode = '42501';
  end if;
  if not exists (select 1 from rentals.employees e where e.id = p_employee_id) then
    raise exception 'That employee was not found.' using errcode = 'P0002';
  end if;
  if char_length(v_title) < 2 or char_length(v_title) > 200 then
    raise exception 'Give the document a title of 2 to 200 characters.' using errcode = 'P0001';
  end if;
  if p_kind is null or p_kind not in ('contract', 'id', 'certificate', 'memo', 'other') then
    raise exception 'Choose the kind of document.' using errcode = '22023';
  end if;
  if p_file_path is null or p_file_path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|png|webp|pdf)$'
     or left(p_file_path, 36) <> p_employee_id::text then
    raise exception 'The file was not attached. Choose it again.' using errcode = 'P0001';
  end if;
  if exists (select 1 from rentals.employee_documents d where d.file_path = p_file_path) then
    raise exception 'That file is already on a document.' using errcode = 'P0001';
  end if;
  insert into rentals.employee_documents (employee_id, title, kind, file_path, shared_with_employee, uploaded_by)
  values (p_employee_id, v_title, p_kind, p_file_path, coalesce(p_shared, true), v_uid)
  returning id into v_id;
  perform rentals.audit_write(
    'employee_document.added', 'employee_documents', v_id::text,
    null, jsonb_build_object('employee_id', p_employee_id, 'kind', p_kind)
  );
  return v_id;
end
$$;

-- Removes the record and answers with the file's name, so the screen can
-- remove the file too.
create or replace function rentals.remove_employee_document(p_document_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row rentals.employee_documents%rowtype;
begin
  if (select auth.uid()) is null or not (select rentals.has_hr_role('hr')) then
    raise exception 'Only HR removes employee documents.' using errcode = '42501';
  end if;
  select * into v_row from rentals.employee_documents d where d.id = p_document_id for update;
  if not found then
    raise exception 'That document was not found.' using errcode = 'P0002';
  end if;
  delete from rentals.employee_documents d where d.id = p_document_id;
  perform rentals.audit_write(
    'employee_document.removed', 'employee_documents', p_document_id::text,
    jsonb_build_object('employee_id', v_row.employee_id, 'kind', v_row.kind), null
  );
  return v_row.file_path;
end
$$;

revoke all on function rentals.add_employee_document(uuid, text, text, text, boolean) from public, anon;
revoke all on function rentals.remove_employee_document(uuid) from public, anon;
grant execute on function rentals.add_employee_document(uuid, text, text, text, boolean) to authenticated;
grant execute on function rentals.remove_employee_document(uuid) to authenticated;

-- For the storage policies of the `rentals-hr` bucket (owner-sql).
-- Read: hr and the admin; the employee, for a document shared with them.
create or replace function rentals.hr_file_readable(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select rentals.has_hr_role('hr')), false) or exists (
    select 1 from rentals.employee_documents d
    where d.file_path = p_name and d.shared_with_employee and d.employee_id = (select rentals.my_employee_id())
  )
$$;

-- Add and remove: hr and the admin, under the folder of an employee record.
create or replace function rentals.hr_file_writable(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select rentals.has_hr_role('hr')), false)
    and p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|png|webp|pdf)$'
    and exists (select 1 from rentals.employees e where e.id::text = left(p_name, 36))
$$;

revoke all on function rentals.hr_file_readable(text) from public, anon;
revoke all on function rentals.hr_file_writable(text) from public, anon;
grant execute on function rentals.hr_file_readable(text) to authenticated;
grant execute on function rentals.hr_file_writable(text) to authenticated;

-- ---------------------------------------------------------------------------
-- Row policies. Reads only: every write goes through the functions above.
-- ---------------------------------------------------------------------------

alter table rentals.employees enable row level security;
revoke all on rentals.employees from public, anon, authenticated;
grant select on rentals.employees to authenticated;
grant select, insert, update on rentals.employees to app_rentals;

drop policy if exists employees_select_hr on rentals.employees;
create policy employees_select_hr on rentals.employees
  for select to authenticated
  using ((select rentals.is_hr_office()));

drop policy if exists employees_select_own on rentals.employees;
create policy employees_select_own on rentals.employees
  for select to authenticated
  using (profile_id = (select auth.uid()));

drop policy if exists employees_select_reports on rentals.employees;
create policy employees_select_reports on rentals.employees
  for select to authenticated
  using (
    supervisor_id is not null
    and supervisor_id = (select rentals.my_employee_id())
    and (select rentals.has_hr_role('supervisor'))
  );

-- employee_private: Row Level Security on, no policy, and no privilege on
-- the table for any signed-in role. The two functions above are the only way in.
alter table rentals.employee_private enable row level security;
revoke all on rentals.employee_private from public, anon, authenticated;
grant select, insert, update on rentals.employee_private to app_rentals;

alter table rentals.compensation enable row level security;
revoke all on rentals.compensation from public, anon, authenticated;
grant select on rentals.compensation to authenticated;
grant select, insert on rentals.compensation to app_rentals;

drop policy if exists compensation_select_payroll on rentals.compensation;
create policy compensation_select_payroll on rentals.compensation
  for select to authenticated
  using ((select rentals.has_hr_role('payroll')));

alter table rentals.employee_documents enable row level security;
revoke all on rentals.employee_documents from public, anon, authenticated;
grant select on rentals.employee_documents to authenticated;
grant select, insert, update, delete on rentals.employee_documents to app_rentals;

drop policy if exists employee_documents_select_hr on rentals.employee_documents;
create policy employee_documents_select_hr on rentals.employee_documents
  for select to authenticated
  using ((select rentals.has_hr_role('hr')));

drop policy if exists employee_documents_select_own on rentals.employee_documents;
create policy employee_documents_select_own on rentals.employee_documents
  for select to authenticated
  using (shared_with_employee and employee_id = (select rentals.my_employee_id()));
