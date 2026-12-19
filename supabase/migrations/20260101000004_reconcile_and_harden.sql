-- Reconcile + harden.
--
-- PART 1 brings the repo in line with objects the Edge Functions already use but that
-- were created by hand in the Supabase dashboard. Every statement is idempotent: on the
-- live project it is a no-op for anything that already exists. It is NOT a substitute for
-- `supabase db pull`: run that once as well and diff the result against this file, because
-- column lists below are inferred from the function code.
--
-- PART 2 is new hardening (rate limiting, separate manage token, retention, policy fix).
-- Apply this migration BEFORE deploying the matching function changes.

-- ===== PART 1: objects referenced by code but missing from earlier migrations ============

create table if not exists admin_config (
  id            int primary key check (id = 1),
  password_hash text not null,
  password_salt text not null,
  session_key   text not null,
  visit_salt    text not null,
  updated_at    timestamptz not null default now()
);

create table if not exists admin_attempts (
  id      bigint generated always as identity primary key,
  ip_hash text not null,
  ok      boolean not null,
  ts      timestamptz not null default now()
);
create index if not exists admin_attempts_ip_ts on admin_attempts (ip_hash, ts);

create table if not exists visits (
  id       bigint generated always as identity primary key,
  ts       timestamptz not null default now(),
  path     text not null,
  referrer text,
  visitor  text,
  device   text,
  tz       text
);
create index if not exists visits_ts on visits (ts);

create table if not exists feedback (
  id         uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  kind       text not null check (kind in ('feedback','suggestion','issue','complaint')),
  message    text not null,
  name       text,
  email      text,
  page       text,
  ip_hash    text,
  status     text not null default 'new' check (status in ('new','in_progress','resolved','dismissed')),
  admin_note text
);
create index if not exists feedback_ip_created on feedback (ip_hash, created_at);

create table if not exists wellness_habits (
  id    text primary key,
  title text not null
);

create table if not exists wellness_profiles (
  id         uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  goals      text[] not null default '{}',
  minutes    int,
  timing     text,
  level      text,
  routine_id text,
  habit_ids  text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists wellness_log (
  profile_id uuid not null references wellness_profiles(id) on delete cascade,
  day        date not null,
  habit_id   text not null,
  primary key (profile_id, day, habit_id)
);

create table if not exists mindful_sessions (
  id         uuid primary key default gen_random_uuid(),
  profile_id uuid not null references wellness_profiles(id) on delete cascade,
  day        date not null,
  kind       text not null,
  minutes    int not null check (minutes between 1 and 60),
  mood       int check (mood between 1 and 5),
  note       text,
  created_at timestamptz not null default now()
);
create index if not exists mindful_sessions_profile_day on mindful_sessions (profile_id, day);

create table if not exists tg_send_log (
  subscriber_id uuid not null references subscribers(id) on delete cascade,
  sent_on       date not null,
  sent_at       timestamptz not null default now(),
  primary key (subscriber_id, sent_on)
);

alter table subscribers
  add column if not exists telegram_status  text not null default 'none',
  add column if not exists telegram_token   uuid not null default gen_random_uuid(),
  add column if not exists telegram_chat_id bigint;
do $$ begin
  alter table subscribers add constraint subscribers_telegram_status_check
    check (telegram_status in ('none','pending','active','stopped'));
exception when duplicate_object then null; end $$;

-- Row-level security on EVERYTHING the functions touch. Tables with no policy are
-- reachable only through the service-role key (the Edge Functions). Re-enabling is harmless.
alter table admin_config       enable row level security;
alter table admin_attempts     enable row level security;
alter table visits             enable row level security;
alter table feedback           enable row level security;
alter table wellness_habits    enable row level security;
alter table wellness_profiles  enable row level security;
alter table wellness_log       enable row level security;
alter table mindful_sessions   enable row level security;
alter table tg_send_log        enable row level security;
alter table wa_send_log        enable row level security;
alter table send_log           enable row level security;
alter table subscribers        enable row level security;

-- Habits are public reference data (the Healthy Living page reads them with the anon key).
do $$ begin
  create policy "public read habits" on wellness_habits for select using (true);
exception when duplicate_object then null; end $$;

-- ===== PART 2: hardening =============================================================

-- 2a. Dates of unreviewed events were readable by anyone with the anon key.
drop policy if exists "public read dates" on event_dates;
create policy "public read dates" on event_dates for select
  using (exists (select 1 from events e where e.id = event_dates.event_id and e.reviewed));

-- 2b. Fixed-window rate limiter used by the Edge Functions (service role only).
create table if not exists rate_limits (
  key          text not null,
  window_start timestamptz not null,
  hits         int not null default 0,
  primary key (key, window_start)
);
alter table rate_limits enable row level security;

create or replace function take_rate_limit(p_key text, p_window_seconds int, p_max int)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  w timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  h int;
begin
  insert into rate_limits (key, window_start, hits) values (p_key, w, 1)
  on conflict (key, window_start) do update set hits = rate_limits.hits + 1
  returning hits into h;
  return h <= p_max;
end $$;
revoke all on function take_rate_limit(text, int, int) from public, anon, authenticated;
grant execute on function take_rate_limit(text, int, int) to service_role;

-- 2c. Separate management credential. unsubscribe_token now only unsubscribes; the new
--     manage_token is what preferences, WhatsApp verification and the Telegram link use.
--     (A volatile default fills every existing row with its own value.)
alter table subscribers add column if not exists manage_token uuid not null default gen_random_uuid();
create unique index if not exists subscribers_manage_token_key      on subscribers (manage_token);
create unique index if not exists subscribers_unsubscribe_token_key on subscribers (unsubscribe_token);
create unique index if not exists subscribers_confirm_token_key     on subscribers (confirm_token);
create unique index if not exists subscribers_telegram_token_key    on subscribers (telegram_token);

alter table subscribers add column if not exists confirmed_at timestamptz;

-- 2d. Admin password hashing strength can be raised without locking anyone out: the admin
--     function re-hashes at the new iteration count on the next successful login.
alter table admin_config add column if not exists password_iter int not null default 100000;

-- 2e. Retention. Remember when someone unsubscribed so their address can be erased later.
alter table subscribers add column if not exists unsubscribed_at timestamptz;
update subscribers set unsubscribed_at = now() where status = 'unsubscribed' and unsubscribed_at is null;

create or replace function subscribers_track_unsubscribe() returns trigger
language plpgsql as $$
begin
  if new.status = 'unsubscribed' and (tg_op = 'INSERT' or old.status is distinct from 'unsubscribed') then
    new.unsubscribed_at := now();
  elsif new.status <> 'unsubscribed' then
    new.unsubscribed_at := null;
  end if;
  return new;
end $$;
drop trigger if exists subscribers_unsub_ts on subscribers;
create trigger subscribers_unsub_ts before insert or update of status on subscribers
  for each row execute function subscribers_track_unsubscribe();

-- Run daily from pg_cron (see cron.sql.template). Returns how many rows were removed.
--   * addresses that unsubscribed more than 30 days ago are erased (logs cascade)
--   * sign-ups never confirmed within 14 days are erased
--   * short-lived bookkeeping tables are trimmed
create or replace function housekeeping() returns jsonb
language plpgsql security definer set search_path = public as $$
declare unsub int; stale int; rl int; att int;
begin
  delete from subscribers where status = 'unsubscribed' and unsubscribed_at < now() - interval '30 days';
  get diagnostics unsub = row_count;
  delete from subscribers where status = 'pending' and coalesce(confirm_sent_at, created_at) < now() - interval '14 days';
  get diagnostics stale = row_count;
  delete from rate_limits where window_start < now() - interval '2 days';
  get diagnostics rl = row_count;
  delete from admin_attempts where ts < now() - interval '7 days';
  get diagnostics att = row_count;
  return jsonb_build_object('unsubscribed_erased', unsub, 'unconfirmed_erased', stale, 'rate_limits', rl, 'admin_attempts', att);
end $$;
revoke all on function housekeeping() from public, anon, authenticated;
grant execute on function housekeeping() to service_role;
