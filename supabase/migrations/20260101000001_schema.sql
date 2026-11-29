-- Daily culture & faith digest: Supabase (Postgres) schema
-- Run in the Supabase SQL editor. Requires extensions pg_cron and pg_net.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 1. Cultures --------------------------------------------------------------
create table cultures (
  id   text primary key,          -- 'hindu', 'christian', ...
  name text not null
);
insert into cultures values
  ('hindu','Hindu'),('christian','Christian'),('muslim','Muslim'),
  ('buddhist','Buddhist'),('jewish','Jewish'),('sikh','Sikh');

-- 2. Events (festivals, fasts, rituals, spiritual practice) ----------------
-- rule = 'fixed'  -> dates live in event_dates (generate yearly from a lunar
--                    calendar library or import; never hand-type lunar dates)
-- rule = 'weekly' -> repeats on `weekday` (0 = Sunday ... 6 = Saturday)
create table events (
  id          uuid primary key default gen_random_uuid(),
  culture_id  text not null references cultures(id),
  type        text not null check (type in ('festival','fast','ritual','spiritual')),
  title       text not null,
  description text not null,
  region      text,                              -- optional, e.g. 'South India'
  language    text not null default 'en',
  rule        text not null check (rule in ('fixed','weekly')),
  weekday     smallint check (weekday between 0 and 6),
  reviewed    boolean not null default false,    -- only reviewed rows are sent
  check ((rule = 'weekly') = (weekday is not null))
);

create table event_dates (
  event_id uuid not null references events(id) on delete cascade,
  on_date  date not null,
  primary key (event_id, on_date)
);
create index on event_dates (on_date);

-- 3. Stories ---------------------------------------------------------------
create table stories (
  id         uuid primary key default gen_random_uuid(),
  culture_id text not null references cultures(id),
  title      text not null,
  body       text not null,
  language   text not null default 'en',
  reviewed   boolean not null default false
);

-- 4. Subscribers -----------------------------------------------------------
create table subscribers (
  id                uuid primary key default gen_random_uuid(),
  email             text not null unique,
  cultures          text[] not null check (cardinality(cultures) > 0),
  language          text not null default 'en',
  timezone          text not null default 'UTC',      -- IANA, e.g. 'Asia/Kolkata'
  send_time         time not null default '07:00',    -- local time
  status            text not null default 'pending'
                    check (status in ('pending','active','unsubscribed')),
  confirm_token     uuid not null default gen_random_uuid(),
  unsubscribe_token uuid not null default gen_random_uuid(),
  created_at        timestamptz not null default now()
);
create index on subscribers (status);

-- 5. Send log: guarantees one email per subscriber per local day ------------
create table send_log (
  subscriber_id uuid not null references subscribers(id) on delete cascade,
  sent_on       date not null,                         -- subscriber's local date
  sent_at       timestamptz not null default now(),
  primary key (subscriber_id, sent_on)
);

-- 6. Row-level security: lock everything; the Edge Function uses the
--    service-role key, which bypasses RLS.
alter table cultures    enable row level security;
alter table events      enable row level security;
alter table event_dates enable row level security;
alter table stories     enable row level security;
alter table subscribers enable row level security;
alter table send_log    enable row level security;

create policy "public read cultures" on cultures for select using (true);
create policy "public read events"   on events   for select using (reviewed);
create policy "public read dates"    on event_dates for select using (true);
create policy "public read stories"  on stories  for select using (reviewed);
-- subscribers and send_log: no policies = no client access.
-- Sign-ups go through the `subscribe` Edge Function, not direct inserts.

-- 7. Helper functions ------------------------------------------------------
-- Everything happening on a date for the given cultures.
create or replace function today_items(p_date date, p_cultures text[], p_lang text default 'en')
returns table (culture_id text, type text, title text, description text)
language sql stable as $$
  select e.culture_id, e.type, e.title, e.description
  from events e
  where e.reviewed
    and e.language = p_lang
    and e.culture_id = any (p_cultures)
    and (
      (e.rule = 'weekly' and e.weekday = extract(dow from p_date)::int)
      or (e.rule = 'fixed' and exists (
            select 1 from event_dates d where d.event_id = e.id and d.on_date = p_date))
    )
  order by (e.rule = 'fixed') desc, e.culture_id;
$$;

-- One story per chosen culture, rotating by day of year.
create or replace function story_for(p_date date, p_cultures text[], p_lang text default 'en')
returns table (culture_id text, title text, body text)
language sql stable as $$
  with ranked as (
    select s.*, row_number() over (partition by s.culture_id order by s.id) - 1 as rn,
           count(*) over (partition by s.culture_id) as total
    from stories s
    where s.reviewed and s.language = p_lang and s.culture_id = any (p_cultures)
  )
  select culture_id, title, body from ranked
  where rn = extract(doy from p_date)::int % total;
$$;

