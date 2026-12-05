# Calendar booking (Google Calendar, Microsoft 365): audit

Date: 2026-12-04. Scope: the calendar contract, the Google and Microsoft adapters, per-person connect, booking from a lead, two-way sync, the dashboard and the AI brief.
Result: no open blocking findings. 538 existing tests plus the new calendar tests pass; typecheck and lint are clean.

## Merge-blocking rules (CLAUDE.md)

| Rule | Status | Evidence |
|---|---|---|
| 1. Tenant isolation | Pass | `sales.meetings` has tenant RLS. `integrations.calendar_channels` is limited to the tenant **and** the person (`own_calendar`). Tests: "never shows one business's meetings or calendar links to another, even with raw SQL" and "Only the teammate themselves can read the channel". |
| 2. Server-side permissions | Pass | Every action calls `assertCan` on the sales workspace. Only the person who booked a meeting can move or cancel it. Tests: "refuses roles without the sales workspace", "keeps reps to their own leads and meetings". |
| 3. Nobody changes their own role | n/a | No role changes. |
| 4. Provider names | Pass, with one decision | Reps see "Google Calendar" or "Microsoft 365" only for **their own** calendar account (connect button, status line). That is the brand of the account they sign in to, not a data provider we resell. Data providers stay hidden. Client secrets live in the vault and are shown masked in the console only. |
| 5. Audit log in the same transaction | Pass | Book, move, cancel, connect, disconnect and expired sign-in all write audit rows inside the same transaction. |
| 6. Module boundaries | Pass | Sales calls the `myCalendar` facade. It never reads `integrations.*` tables. Meetings are published as events (`meeting.booked/rescheduled/cancelled/responded`). |
| 7. Tests first | Pass | 16 adapter tests and 15 booking, sync and isolation tests. |
| 8. Five states | Pass | Meeting panel states: empty ("No free times…"), loading ("Finding your free times…"), error (with Try again), success (booked list and timeline entry), permission denied / blocked (opted out, do-not-contact, no email, closed lead, not connected, expired sign-in). One primary action (Book meeting). Keyboard: native buttons with `aria-pressed`, labelled fieldset, focusable chips. Phone width: wrapping rows. Existing classes only, no restyle. |

## Security (OWASP ASVS L2)

- **OAuth (V51):** Authorization code with PKCE, a state cookie, and least-privilege scopes.
  - Google: `calendar.freebusy` plus `calendar.events.owned`, never full `calendar`.
  - Microsoft: `Calendars.ReadWrite` plus `offline_access`.
  - If a required scope is missing, the callback refuses with a plain message.
  - Refresh tokens are encrypted per person, bound with AAD to tenant, user and provider.
- **Webhooks (V13):**
  - Each person gets a random notify address (stored only as a hash) and a secret, encrypted with its own AAD. The secret is compared in constant time.
  - Google requires the channel token and channel id. Microsoft requires clientState on every item and the subscription id.
  - A notice is never trusted. It only marks the person for a re-read with their own token.
  - Body capped at 200 KB, checked from `content-length` before reading (fixed in this audit).
  - The Graph validation echo is `text/plain` with `nosniff`.
- **Untrusted provider data (V5):** All responses are parsed with zod `safeParse`. Join links must be https (checked in code and by a DB constraint, rendered with `rel="noopener noreferrer"`). Titles synced from the calendar are capped at 200 characters. Graph `nextLink` is followed only on the Graph host. Errors never echo provider bodies.
- **AI (prompt injection):** Meeting titles enter the brief as numbered, fenced sources through the existing guard. They are never treated as instructions.
- **Privacy:** Busy times are used once and never stored. We store only the meetings we booked, and the contact is linked by email hash. Opt-outs and the do-not-contact list block booking.

## Engineering (Twelve-Factor, rulebook section 4)

- One adapter per provider behind the `CalendarProvider` contract. Both are flagged (`GOOGLE_CALENDAR_ADAPTER`, `MICROSOFT_CALENDAR_ADAPTER`), versioned 1.0.0, and use the demo calendar when off.
- Calls go through `invoke()` with timeouts, retries, a rate limit (300 a minute, below both providers' caps), a circuit breaker and the provider call log.
- Config comes from the env (client ids, `APP_URL`, `MICROSOFT_CALENDAR_TENANT`). Secrets are in the vault.
- Sync is driven both by notifications and by the existing cron (`/api/jobs/run`): anyone with a notice, or whose last read is more than 15 minutes old, is re-read. Channels renew a day before they expire.

## Follow-ups (not blocking)

1. Add `/api/calendar/notify/*` to the Cloudflare rate-limit rule that covers `/api/webhooks/*` (an edge setting, the same as the other public webhooks).
2. A burst of notifications triggers one re-read each. The provider rate limit caps this. Debounce if logs show bursts.
3. Microsoft has no token revoke endpoint. On disconnect we delete our tokens, and the person can remove the app at myapps.microsoft.com.
