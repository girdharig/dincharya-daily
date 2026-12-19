-- Behaviour checks for migration 20260101000004. Any failed check raises and stops the run.
\set ON_ERROR_STOP on
create or replace function pg_temp.check(label text, ok boolean) returns void language plpgsql as $$
begin if not ok then raise exception 'FAILED: %', label; end if; raise notice 'ok: %', label; end $$;

-- rate limiter: the first 3 hits pass, the rest don't, other keys are independent
select pg_temp.check('limiter allows up to max',
  (select string_agg(take_rate_limit('k1', 3600, 3)::text, ',') from generate_series(1,5)) = 'true,true,true,false,false');
select pg_temp.check('limiter keys are independent', take_rate_limit('k2', 3600, 3));

insert into subscribers (email, cultures, status, created_at) values
  ('a@x.test', '{hindu}', 'active', now()),
  ('b@x.test', '{hindu}', 'active', now()),
  ('old-unsub@x.test', '{hindu}', 'active', now()),
  ('fresh-unsub@x.test', '{hindu}', 'active', now()),
  ('stale-pending@x.test', '{hindu}', 'pending', now() - interval '40 days'),
  ('new-pending@x.test', '{hindu}', 'pending', now() - interval '2 days'),
  ('resub@x.test', '{hindu}', 'pending', now() - interval '400 days');
select pg_temp.check('every subscriber has its own manage_token', (select count(distinct manage_token) from subscribers) = 7);
update subscribers set confirm_sent_at = now() - interval '1 hour' where email = 'resub@x.test';

update subscribers set status = 'unsubscribed' where email in ('old-unsub@x.test', 'fresh-unsub@x.test');
select pg_temp.check('unsubscribing stamps unsubscribed_at', (select count(*) from subscribers where unsubscribed_at is not null) = 2);
update subscribers set unsubscribed_at = now() - interval '45 days' where email = 'old-unsub@x.test';
update subscribers set status = 'active' where email = 'fresh-unsub@x.test';
select pg_temp.check('re-activating clears unsubscribed_at', (select unsubscribed_at is null from subscribers where email = 'fresh-unsub@x.test'));
update subscribers set status = 'unsubscribed' where email = 'fresh-unsub@x.test';

insert into send_log select id, current_date from subscribers where email = 'old-unsub@x.test';
select housekeeping();
select pg_temp.check('housekeeping erases only stale rows',
  (select string_agg(email, ',' order by email) from subscribers)
  = 'a@x.test,b@x.test,fresh-unsub@x.test,new-pending@x.test,resub@x.test');
select pg_temp.check('send_log rows cascade with the subscriber', (select count(*) from send_log) = 0);

insert into events (id, culture_id, type, title, description, rule, reviewed) values
  ('00000000-0000-0000-0000-000000000001', 'hindu', 'festival', 'Public', 'd', 'fixed', true),
  ('00000000-0000-0000-0000-000000000002', 'hindu', 'festival', 'Draft',  'd', 'fixed', false);
insert into event_dates values ('00000000-0000-0000-0000-000000000001', '2026-12-25'), ('00000000-0000-0000-0000-000000000002', '2026-12-26');
grant usage on schema public to anon;
grant select on events, event_dates, rate_limits, admin_config, subscribers, feedback to anon;

set role anon;
select pg_temp.check('anon sees dates only for reviewed events', (select count(*) from event_dates) = 1);
select pg_temp.check('anon cannot read admin_config', (select count(*) from admin_config) = 0);
select pg_temp.check('anon cannot read subscribers', (select count(*) from subscribers) = 0);
select pg_temp.check('anon cannot read feedback', (select count(*) from feedback) = 0);
do $$ begin
  begin perform take_rate_limit('x', 1, 1); raise exception 'FAILED: anon could call take_rate_limit';
  exception when insufficient_privilege then raise notice 'ok: anon cannot call take_rate_limit'; end;
  begin perform housekeeping(); raise exception 'FAILED: anon could call housekeeping';
  exception when insufficient_privilege then raise notice 'ok: anon cannot call housekeeping'; end;
end $$;
reset role;
set role service_role;
select pg_temp.check('service_role can call the limiter', take_rate_limit('x', 60, 5));
reset role;
