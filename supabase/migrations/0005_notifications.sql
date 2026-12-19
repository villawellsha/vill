-- Triple R Rentals · build step 3 · notifications.
--
-- One row per in-app message. Rows are written only by notify() on the
-- privileged server connection. (user_id, dedupe_key) is unique, so a message
-- with a key is written, and emailed, once however often the caller runs.

create table if not exists rentals.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references rentals.profiles (id) on delete cascade,
  kind text not null,
  title text not null,
  body text not null default '',
  link text
    constraint notifications_link_check
    check (link is null or (link like '/%' and link not like '//%' and position('\' in link) = 0)),
  dedupe_key text,
  email_status text not null default 'not_requested'
    constraint notifications_email_status_check
    check (email_status in ('not_requested', 'not_configured', 'pending', 'sent', 'failed')),
  read_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint notifications_dedupe_unique unique (user_id, dedupe_key)
);

create index if not exists notifications_user_idx on rentals.notifications (user_id, created_at desc);

drop trigger if exists notifications_touch on rentals.notifications;
create trigger notifications_touch
  before update on rentals.notifications
  for each row execute function rentals.touch();

-- Row Level Security
--   every signed-in role : read their own; mark their own read (read_at only)
--   admin                : read all
--   nobody               : insert, delete, or change the text
alter table rentals.notifications enable row level security;

revoke all on rentals.notifications from public, anon, authenticated;
grant select on rentals.notifications to authenticated;
grant update (read_at) on rentals.notifications to authenticated;
grant select, insert, update, delete on rentals.notifications to app_rentals;

drop policy if exists notifications_select_own on rentals.notifications;
create policy notifications_select_own on rentals.notifications
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists notifications_select_admin on rentals.notifications;
create policy notifications_select_admin on rentals.notifications
  for select to authenticated
  using ((select rentals.is_admin()));

drop policy if exists notifications_update_own on rentals.notifications;
create policy notifications_update_own on rentals.notifications
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
