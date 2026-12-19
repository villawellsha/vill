-- Triple R Rentals · build step 2 · changing roles.
--
-- Roles change in one place: rentals.admin_set_role(), which checks the caller
-- is an admin. Two triggers hold on every path (the function, the privileged
-- connection, the operator's SQL): the last admin cannot be removed, and every
-- role change is written to audit_log.

create or replace function rentals.profiles_guard_last_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.role = 'admin' and (tg_op = 'DELETE' or new.role <> 'admin') then
    -- One at a time, so two admins cannot demote each other in the same moment.
    perform pg_advisory_xact_lock(hashtext('rentals.profiles.admin'));
    if not exists (select 1 from rentals.profiles p where p.role = 'admin' and p.id <> old.id) then
      raise exception 'Cannot remove the last admin. Make another person an admin first.'
        using errcode = 'P0001';
    end if;
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end
$$;

create or replace function rentals.profiles_audit_role_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform rentals.audit_write(
    'profile.role_changed',
    'profiles',
    new.id::text,
    jsonb_build_object('role', old.role, 'hr_role', old.hr_role),
    jsonb_build_object('role', new.role, 'hr_role', new.hr_role)
  );
  return new;
end
$$;

revoke all on function rentals.profiles_guard_last_admin() from public, anon, authenticated;
revoke all on function rentals.profiles_audit_role_change() from public, anon, authenticated;

drop trigger if exists profiles_guard_last_admin on rentals.profiles;
create trigger profiles_guard_last_admin
  before update of role or delete on rentals.profiles
  for each row execute function rentals.profiles_guard_last_admin();

drop trigger if exists profiles_audit_role_change on rentals.profiles;
create trigger profiles_audit_role_change
  after update of role, hr_role on rentals.profiles
  for each row
  when (old.role is distinct from new.role or old.hr_role is distinct from new.hr_role)
  execute function rentals.profiles_audit_role_change();

-- The admin users screen calls this as the signed-in admin.
create or replace function rentals.admin_set_role(p_user_id uuid, p_role text, p_hr_role text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before rentals.profiles%rowtype;
begin
  if (select auth.uid()) is null or not (select rentals.is_admin()) then
    raise exception 'Only an admin can change roles.' using errcode = '42501';
  end if;
  if p_role is null or p_role not in ('tenant', 'employee', 'caretaker', 'staff', 'admin') then
    raise exception 'Unknown role.' using errcode = '22023';
  end if;
  if p_hr_role is null or p_hr_role not in ('none', 'supervisor', 'hr', 'payroll') then
    raise exception 'Unknown HR role.' using errcode = '22023';
  end if;

  select * into v_before from rentals.profiles where id = p_user_id for update;
  if not found then
    raise exception 'No such person.' using errcode = 'P0002';
  end if;

  if v_before.role = p_role and v_before.hr_role = p_hr_role then
    return jsonb_build_object('id', p_user_id, 'role', p_role, 'hr_role', p_hr_role, 'changed', false);
  end if;

  update rentals.profiles set role = p_role, hr_role = p_hr_role where id = p_user_id;

  return jsonb_build_object('id', p_user_id, 'role', p_role, 'hr_role', p_hr_role, 'changed', true);
end
$$;

revoke all on function rentals.admin_set_role(uuid, text, text) from public, anon;
grant execute on function rentals.admin_set_role(uuid, text, text) to authenticated;
