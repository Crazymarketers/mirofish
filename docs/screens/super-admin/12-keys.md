# Platform console · Keys &amp; webhooks · flow

Source: `source/flow-sa-12-keys.dc.html` (exact design file; open it beside this note).

## Visible copy and template holes

Skip to main content · CONSOLE · Menu · Platform · internal · Overview · Businesses · Products & partners · Plans & pricing · Integrations · Provider routing · Customer data oversight · Security alerts · {{secN}} · System health · Audit log · Every action is logged · Changes made here are written to the audit log. · Sign out · Platform console · production (demo) · Keys & webhooks · {{x.l}} · {{x.t}} · Nothing matches. Try a business or partner name. · {{healthL}} · NA · Platform staff only · This console is for platform staff. · You’re signed in as a business user. Business accounts can’t open it. · Go to staff sign-in · Integrations · Integrations · Keys & webhooks · Keys the platform holds, deliveries it sends, and sign-ins that belong to businesses. Keys are never shown in full. · {{t.l}} · {{t.n}} · Partner · Key · Rotates · Status · {{r.n}} · {{r.mask}} · {{r.rot}} · {{r.st}} · Rotate · {{r.vl}} · Deliveries are retried three times, then wait here. · Send all again · Event · Sent to · Problem · When · Status · {{r.e}} · {{r.t}} · {{r.p}} · {{r.w}} · {{r.st}} · Send again · Service · Businesses signed in · What we can see · {{r.n}} · {{r.c}} · {{r.s}} · Businesses sign in to these themselves. The platform never sees their passwords. · We couldn’t load keys & webhooks · Nothing was lost. Check your connection and try again, or copy the details for support. · Try again · Copy error details · {{cfT}} · {{cfD}} · Reason (saved in the audit log) · Type “{{cfTypeT}}” to confirm · {{cfe}} · Cancel · {{cfBtn}} · {{toast}} · Undo

## Screen logic and mock data

In the source file's `<script type="text/x-dc">` block: the shared console shell first, then this screen's data and `renderVals()`.
