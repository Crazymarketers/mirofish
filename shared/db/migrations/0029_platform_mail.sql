-- Platform email (invites, sign-up codes, password resets and notices, security alerts, billing receipts) through the
-- platform's own email account, never sales outreach. A delivery log keyed by the provider's email id: the recipient
-- is kept only as a privacy fingerprint and a domain, never the address or the message. Platform-only tables: no
-- business can read them. Numbered 0029 so it sits after billing's 0028 whatever order the open branches merge in.

-- ---------- The provider row (super admin console only; businesses never see the name) ----------
alter table integrations.providers drop constraint providers_category_check;
alter table integrations.providers add constraint providers_category_check
  check (category in ('signals','contacts','verification','voice','ai','payments','ads','research','outreach','calendar','email'));
insert into integrations.providers(key, display_name, category, status, pillar, business_label, key_type, used_for, backup, sort)
values ('Resend', 'Resend', 'email', 'connected', 'Platform', 'Account email', 'Platform key', 'Platform email only: invites, codes, password resets, security alerts and receipts. Never sales outreach.', 'None', 70)
on conflict (key) do nothing;

-- ---------- What we handed to the provider ----------
create table integrations.mail_messages (
  id uuid primary key default gen_random_uuid(),
  provider_key text not null check (length(provider_key) <= 60),
  provider_message_id text check (provider_message_id is null or length(provider_message_id) <= 200),
  template text not null check (template in ('signup_code','invite','password_reset','password_changed','security_alert','billing_receipt')),
  tenant_id uuid references identity.tenants(id) on delete set null,
  recipient_hash text not null check (length(recipient_hash) <= 128),
  recipient_domain text not null check (length(recipient_domain) <= 120),
  status text not null check (status in ('sent','failed','delayed','delivered','bounced','complained','suppressed')),
  error text check (error is null or length(error) <= 200),
  created_at timestamptz not null default now(),
  last_event_at timestamptz
);
create unique index mail_messages_provider_id on integrations.mail_messages(provider_key, provider_message_id) where provider_message_id is not null;
create index mail_messages_created on integrations.mail_messages(created_at);
create index mail_messages_recipient on integrations.mail_messages(recipient_hash);

-- ---------- What the provider told us happened (signed webhooks, each claimed once in webhook_receipts) ----------
create table integrations.mail_events (
  id bigint generated always as identity primary key,
  message_id uuid references integrations.mail_messages(id) on delete cascade,
  provider_key text not null check (length(provider_key) <= 60),
  event_type text not null check (event_type in ('sent','delivered','delivery_delayed','bounced','complained','failed','suppressed','opened','clicked','other')),
  template text check (template is null or length(template) <= 40),
  bounce_type text check (bounce_type is null or length(bounce_type) <= 40),
  bounce_sub_type text check (bounce_sub_type is null or length(bounce_sub_type) <= 60),
  recipient_domain text check (recipient_domain is null or length(recipient_domain) <= 120),
  tenant_id uuid references identity.tenants(id) on delete set null,
  occurred_at timestamptz not null,
  received_at timestamptz not null default now()
);
create index mail_events_occurred on integrations.mail_events(occurred_at);

do $$
declare t text;
begin
  foreach t in array array['integrations.mail_messages','integrations.mail_events'] loop
    execute format('alter table %s enable row level security', t);
    execute format('alter table %s force row level security', t);
    execute format('create policy platform_only on %s using (app.is_platform()) with check (app.is_platform())', t);
  end loop;
end $$;
grant select, insert, update, delete on integrations.mail_messages, integrations.mail_events to proveandlaunch_app;

-- ---------- A security alert kind for bounces, complaints and failures ----------
alter table admin.security_alerts drop constraint if exists security_alerts_kind_check;
alter table admin.security_alerts add constraint security_alerts_kind_check
  check (kind in ('unusual_login','mass_export','failed_permission_check','key_leak','brute_force','privacy_deadline','email_delivery'));
