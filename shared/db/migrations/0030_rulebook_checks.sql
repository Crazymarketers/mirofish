-- Rulebook check (2026-12-04): fixes found while checking every integration against docs/integration-rulebook.md.

-- A data provider can pass on a person's removal request (Lusha, TheirStack and Treg's vendors require us to act on
-- them within 30 days). The super admin logs it like any other deletion request, with its own channel.
alter table privacy.deletion_requests drop constraint if exists deletion_requests_channel_check;
alter table privacy.deletion_requests add constraint deletion_requests_channel_check
  check (channel in ('web','email','phone','business','provider','other'));

-- A plan change that couldn't reach Stripe still takes effect in the app; the subscription is brought in line on the
-- next scheduled run instead of failing the owner's change.
alter table billing.accounts add column subscription_sync_due boolean not null default false;

-- Calendar change notices arrive in bursts and are resent. The first in a minute starts a re-read at once; the rest are
-- acknowledged and left to it (or to the scheduler), so a duplicate notice makes no extra calendar calls.
alter table integrations.calendar_channels add column notified_at timestamptz;
