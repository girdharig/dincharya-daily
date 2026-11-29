-- Throttle for confirmation emails
alter table subscribers add column if not exists confirm_sent_at timestamptz;

-- Fixed-date events in the next N days (used by the app's Upcoming tab)
create or replace function upcoming_items(p_from date, p_days int, p_cultures text[], p_lang text default 'en')
returns table (on_date date, culture_id text, type text, title text, description text)
language sql stable as $$
  select d.on_date, e.culture_id, e.type, e.title, e.description
  from event_dates d
  join events e on e.id = d.event_id
  where e.reviewed
    and e.language = p_lang
    and e.culture_id = any (p_cultures)
    and d.on_date >= p_from
    and d.on_date < p_from + least(greatest(p_days, 1), 366)
  order by d.on_date, e.culture_id;
$$;
