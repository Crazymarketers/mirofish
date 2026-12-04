# Calendar booking: Rulebook go-live checklist (section 7)

Run 2026-12-04 against Google Calendar and Microsoft 365. ✅ done in code · 🟡 done, needs a setting or a check at launch · ⛔ owed before going live.

| # | Item | Status | Notes |
|---|---|---|---|
| 1 | Terms reviewed; caching and resale rights confirmed in writing | ⛔ | Our design stores no calendar data beyond meetings we booked and resells nothing, which fits Google's API Services User Data Policy and Microsoft's API terms. Someone still has to read and accept both sets of terms when creating the apps, and get the privacy policy updated to mention calendar access. |
| 2 | Entry added to the integration register | ✅ | Two rows added to `docs/integration-rulebook.md` section 6. |
| 3 | Adapter built behind the shared contract | ✅ | `CalendarProvider` contract; `google-calendar.ts`, `microsoft-calendar.ts`, demo adapter. |
| 4 | Data normalized; source and dates stored | ✅ | Events are normalised to one shape. Each meeting stores created and updated times; its calendar event id is linked through the shared external-refs table, and the last sync time is kept per person. |
| 5 | Cache-first logic (if license allows) | ✅ (n/a) | Free/busy is live by design and never cached. Meetings we booked are read from our store. |
| 6 | Retries, rate limits, timeouts, circuit breaker | ✅ | 8 s timeout, 3 attempts with backoff, 300/min cap, breaker after 5 failures, 60 s cool-down. |
| 7 | Keys in vault; least-privilege scope; rotation scheduled | 🟡 | Client secrets are in the vault (console, masked). Scopes: Google `calendar.freebusy` + `calendar.events.owned`; Microsoft `Calendars.ReadWrite`. **Owed:** paste both client secrets and set a 90-day rotation reminder. Microsoft client secrets expire (max 24 months), so set that date in the reminder too. |
| 8 | Opt-out, deletion and suppression list connected | ✅ | Booking is refused for opted-out contacts, the do-not-contact list, closed leads and contacts with no email. Meetings delete with the lead (cascade). |
| 9 | Call, text and email compliance | ✅ (n/a) | Invitations come from the rep's own calendar to a contact they are working; no bulk sending. |
| 10 | Usage and credit tracking per tenant tested | ✅ | Every call is logged per tenant and person in `integrations.provider_calls` (tested). Calendar calls cost 0 credits. |
| 11 | Tenant isolation and permission tests passing | ✅ | Full suite green, including raw-SQL isolation and per-person channel tests. |
| 12 | Monitoring and alerts live | 🟡 | Failures feed the existing breaker and super admin alerts; refused notifications log a warning. **Owed:** add `/api/calendar/notify/*` to the Cloudflare rate-limit rule, and make sure the cron hitting `/api/jobs/run` is on (it drives the 15-minute catch-up and channel renewal). |
| 13 | Super admin sign-off | ⛔ | After the steps below, connect a real calendar on a test lead, book, move in the calendar app, cancel, and check the timeline. |

## Setup owed before switching on (in order)

1. **Database:** apply migrations `0025_user_connections.sql` (from the RingCentral work), `0026_calendar.sql` and `0027_ringcentral.sql` on Supabase.
2. **Google Cloud:**
   - Create an OAuth client (Web).
   - Redirect URI: `https://<APP_URL>/api/oauth/GoogleCalendar/callback`.
   - Enable the Calendar API.
   - Add the two scopes and submit for sensitive-scope verification, with a demo video and justification. Allow about a week. Until it is verified, only test users can connect.
3. **Microsoft Entra:**
   - Register a multi-tenant app with a Web redirect `https://<APP_URL>/api/oauth/Microsoft365/callback`.
   - Add the delegated `Calendars.ReadWrite`, `offline_access`, `openid` and `email` permissions.
   - Create a client secret. Publisher verification is recommended, so customers' admins see a verified app.
4. **Cloudflare env:** `GOOGLE_CALENDAR_CLIENT_ID`, `MICROSOFT_CALENDAR_CLIENT_ID`, and an https `APP_URL`. Notifications need https; without it, sync still runs every 15 minutes. Optionally set `MICROSOFT_CALENDAR_TENANT` (default `common`).
5. **Console:** paste each client secret on the GoogleCalendar and Microsoft365 integration pages.
6. **Switch on:** `GOOGLE_CALENDAR_ADAPTER=live` and `MICROSOFT_CALENDAR_ADAPTER=live`. While these are off, everyone gets the demo calendar.
