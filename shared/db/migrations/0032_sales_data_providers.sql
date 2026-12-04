-- The sales data partners on the super admin Integrations screen. Until now these rows came only from the demo seed, so a
-- live database (which never runs the seed) showed no Apollo, Lusha, Treg or TheirStack card and had nowhere to paste a key.
-- Each starts disconnected: the super admin pastes the key on the card, and the adapter's flag (APOLLO_ADAPTER=live etc.)
-- turns live calls on. Existing rows (a seeded or hand-made database) are left as they are.
insert into integrations.providers(key, display_name, category, status, pillar, business_label, key_type, used_for, backup, sort)
values
  ('TheirStack', 'TheirStack', 'signals', 'disconnected', 'Sales data', 'Signals', 'Platform key', 'Buying signals and job data', 'None', 0),
  ('Apollo', 'Apollo', 'contacts', 'disconnected', 'Sales data', 'Contact Network', 'Platform key', 'Decision-makers and contact data', 'Lusha', 1),
  ('Lusha', 'Lusha', 'contacts', 'disconnected', 'Sales data', 'Backup Network', 'Platform key', 'Backup contact data', 'Apollo', 2),
  ('treg', 'treg', 'verification', 'disconnected', 'Sales data', 'Verify', 'Platform key', 'Verification, backup contacts and company details', 'ZeroBounce', 3)
on conflict (key) do nothing;
