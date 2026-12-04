-- Stripe billing, test mode first: subscription state from Stripe's webhooks, and usage the credit ledger can add up
-- by kind (lookups, call minutes, texts, numbers, AI) for the owner's billing page and the console's revenue view.
-- Card details never reach this database: Stripe holds them; only the brand and last four digits are kept for display.

-- What Stripe last told us about the business's subscription (customer.subscription.created / updated / deleted).
alter table billing.accounts add column subscription_status text
  check (subscription_status is null or subscription_status in ('incomplete','incomplete_expired','trialing','active','past_due','canceled','unpaid','paused'));
alter table billing.accounts add column current_period_end timestamptz;

-- Every usage entry says which price-book operation it paid for and how many units (lookups, minutes, text parts).
alter table billing.credit_ledger add column op text check (op is null or op ~ '^[a-z_]{1,40}$');
alter table billing.credit_ledger add column units int check (units is null or units >= 0);
create index credit_ledger_usage on billing.credit_ledger(tenant_id, created_at) where kind = 'usage';

-- Usage written before this migration: recover the operation from the reason text the writers used.
update billing.credit_ledger set op = case
    when reason like 'Contact lookup:%' or reason like 'Phone lookup:%' then 'lookup'
    when reason like 'Text,%' then 'sms'
    when reason like 'Call,%' then 'minute'
    when reason like 'AI assistant:%' then 'ai'
    when reason like 'Phone number%' then 'number'
  end
  where kind = 'usage' and op is null;
update billing.credit_ledger set units = coalesce(nullif(substring(reason from '^Call, ([0-9]+) min'), '')::int,
    nullif(substring(reason from '^Text, ([0-9]+) part'), '')::int, 1)
  where kind = 'usage' and op is not null and units is null;

