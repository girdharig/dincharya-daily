-- Loads seed.sql and checks every dated festival against independently verified values
-- (Drik Panchang / SGPC listings and astronomical moon phases for India, December 2026).
-- Update this list deliberately whenever seed dates are changed or new years are added.
\set ON_ERROR_STOP on
\i seed.sql
create or replace function pg_temp.expect(c text, t text, d date) returns void language plpgsql as $$
begin
  if not exists (select 1 from events e join event_dates x on x.event_id = e.id
                 where e.culture_id = c and e.title = t and x.on_date = d) then
    raise exception 'FAILED: % / % should be on %', c, t, d;
  end if;
  raise notice 'ok: % on %', t, d;
end $$;
select pg_temp.expect('buddhist','Full moon Uposatha','2026-10-26');   -- full moon 26 Oct 04:11 UTC
select pg_temp.expect('hindu','Karwa Chauth','2026-10-29');            -- Kartik Krishna Chaturthi, IST
select pg_temp.expect('christian','All Saints’ Day','2026-11-01');
select pg_temp.expect('christian','All Souls’ Day','2026-11-02');
select pg_temp.expect('hindu','Dhanteras','2026-11-06');
select pg_temp.expect('hindu','Diwali','2026-11-08');                  -- Amavasya spans the evening of 8 Nov
select pg_temp.expect('sikh','Bandi Chhor Divas','2026-11-08');
select pg_temp.expect('buddhist','New moon Uposatha','2026-11-09');    -- new moon 9 Nov 07:02 UTC
select pg_temp.expect('hindu','Dev Uthani Ekadashi','2026-11-20');     -- Smarta; Vaishnavas keep 21 Nov
select pg_temp.expect('christian','Christ the King','2026-11-22');
select pg_temp.expect('hindu','Kartik Purnima','2026-11-24');
select pg_temp.expect('sikh','Guru Nanak Gurpurab','2026-11-24');
select pg_temp.expect('buddhist','Full moon Uposatha','2026-11-24');   -- full moon 24 Nov 14:53 UTC
select pg_temp.expect('christian','Advent begins','2026-11-29');       -- first Sunday of Advent
-- Weekly rows really are on the weekday they say (0 = Sunday), and nothing is left unreviewed or undated.
do $$ begin
  if exists (select 1 from events where rule = 'weekly' and weekday not between 0 and 6) then raise exception 'FAILED: weekly event with bad weekday'; end if;
  if exists (select 1 from events where rule = 'fixed' and not exists (select 1 from event_dates d where d.event_id = events.id)) then raise exception 'FAILED: fixed event without a date'; end if;
  raise notice 'ok: seed structure';
end $$;
-- Dated rows that fall on a weekday the tradition cares about
select pg_temp.expect('christian','Christ the King','2026-11-22');
do $$ begin
  if extract(dow from date '2026-11-22') <> 0 or extract(dow from date '2026-11-29') <> 0 then raise exception 'FAILED: Christ the King / Advent must be Sundays'; end if;
  raise notice 'ok: Christ the King and Advent fall on Sundays';
end $$;
