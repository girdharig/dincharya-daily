alter table subscribers
  add column if not exists phone text check (phone is null or phone ~ '^\+[1-9][0-9]{7,14}$'),
  add column if not exists whatsapp_status text not null default 'none'
      check (whatsapp_status in ('none','pending','active','stopped')),
  add column if not exists whatsapp_consent_at timestamptz,
  add column if not exists wa_code_hash text,
  add column if not exists wa_code_expires timestamptz,
  add column if not exists wa_code_sent_at timestamptz,
  add column if not exists wa_code_attempts int not null default 0;
create index if not exists subscribers_phone_idx on subscribers (phone);

create table if not exists wa_send_log (
  subscriber_id uuid not null references subscribers(id) on delete cascade,
  sent_on       date not null,
  sent_at       timestamptz not null default now(),
  primary key (subscriber_id, sent_on)
);
alter table wa_send_log enable row level security;
