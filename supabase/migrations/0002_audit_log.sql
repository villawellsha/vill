-- Triple R Rentals · build step 2 · audit_log (needed by the role function of
-- migration 0003; the rest of the platform services are build step 3).
--
-- One append-only log: who, what, when, the record, the values before and after.

-- Refuses the statement. Attached to every "never edited" table.
create or replace function rentals.refuse_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '% is append-only: % is not allowed', tg_table_name, lower(tg_op)
    using errcode = 'P0001';
end
$$;

revoke all on function rentals.refuse_change() from public, anon, authenticated;

create table if not exists rentals.audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid,          -- the signed-in person; null for the system or the operator's SQL
  actor_role text,
  action text not null,   -- for example 'profile.role_changed'
  table_name text,
  record_id text,
  before jsonb,
  after jsonb,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()  -- by convention; never changes
);

create index if not exists audit_log_created_at_idx on rentals.audit_log (created_at desc);
create index if not exists audit_log_record_idx on rentals.audit_log (table_name, record_id);

drop trigger if exists audit_log_append_only on rentals.audit_log;
create trigger audit_log_append_only
  before update or delete on rentals.audit_log
  for each row execute function rentals.refuse_change();

drop trigger if exists audit_log_no_truncate on rentals.audit_log;
create trigger audit_log_no_truncate
  before truncate on rentals.audit_log
  for each statement execute function rentals.refuse_change();

-- The only way rows are written. Not callable by signed-in people, so the log
-- cannot be forged: it is called by security-definer rule functions and
-- triggers, and by the privileged server connection.
create or replace function rentals.audit_write(
  p_action text,
  p_table_name text,
  p_record_id text,
  p_before jsonb,
  p_after jsonb,
  p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  insert into rentals.audit_log (actor_id, actor_role, action, table_name, record_id, before, after, note)
  values ((select auth.uid()), (select rentals.auth_role()), p_action, p_table_name, p_record_id, p_before, p_after, p_note)
  returning id into v_id;
  return v_id;
end
$$;

revoke all on function rentals.audit_write(text, text, text, jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function rentals.audit_write(text, text, text, jsonb, jsonb, text) to app_rentals;

-- Row Level Security: admin reads; nobody writes directly.
alter table rentals.audit_log enable row level security;

revoke all on rentals.audit_log from public, anon, authenticated;
grant select on rentals.audit_log to authenticated;
grant select, insert on rentals.audit_log to app_rentals;

drop policy if exists audit_log_select_admin on rentals.audit_log;
create policy audit_log_select_admin on rentals.audit_log
  for select to authenticated
  using ((select rentals.is_admin()));
