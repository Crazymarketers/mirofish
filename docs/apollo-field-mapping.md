# Apollo → ProveAndLaunch field mapping

Read from docs.apollo.io on 2026-12-03, and checked against two free live calls (credit usage, people search). Business owners and salespeople never see the word Apollo; the source is stored as `apollo` and shown only in the super admin console.

## findCompanies → POST /api/v1/mixed_companies/search (1 Apollo credit per page)

| Ours (CompanyHit) | Apollo field | Notes |
|---|---|---|
| ref | organizations[].id | Opaque id, kept for findContacts and enrichCompany |
| name | name | Control characters and markup stripped, 200 chars max |
| website | primary_domain, else website_url host | Must look like a domain, else empty |
| founded | founded_year | Only if after 1800 |
| staff, sizeBand | not in search results | Filled by enrichCompany. Until then the band comes from the size filter the rep picked |
| city | not in search results | Filled by enrichCompany |
| revenueBand | not in search results | Filled by enrichCompany |
| industry | the rep's filter | Apollo industry names are not shown |
| signals | none | Buying signals come from the signals provider, not Apollo |

Request: `q_organization_keyword_tags` from our industry list plus keywords, `organization_locations` ("TX" becomes "Texas"), `organization_num_employees_ranges` ("11,50"), `page`, `per_page` 25.

## enrichCompany → GET /api/v1/organizations/{id} (1 Apollo credit)

| Ours | Apollo field |
|---|---|
| staff, sizeBand | estimated_num_employees |
| city | city + state (state shortened to "TX") |
| revenueBand | annual_revenue_printed ("$4.2M") |
| locations | num_retail_locations, when above 1 |
| website, founded, name | as in search |
| signals (hiring) | organization_headcount_six_month_growth above 10% becomes "Headcount up N% in 6 months" |

## findContacts → POST /api/v1/mixed_people/api_search (free)

| Ours (ContactHit) | Apollo field | Notes |
|---|---|---|
| ref | people[].id | |
| name | first_name + last_name_obfuscated ("Maria Lo***z") | Full last name only after a reveal |
| title | title | May be null |
| emailMasked | has_email true → "•••@•••" | No email in search |
| phoneMasked | has_direct_phone "Yes" → "•••"; "Maybe…" → "•••" with "may be available" | |

Request: `organization_ids` = [company ref], `per_page` 25.

## enrichContact (email) → POST /api/v1/people/match (1 credit if an email or new details come back)

| Ours (EnrichedContact) | Apollo field | Notes |
|---|---|---|
| email | person.email | Lower-cased, must be a valid address |
| verified | person.email_status == "verified" | We charge the business only when verified |
| name | person.first_name + last_name | Replaces the masked name |
| phone | not requested here | See phone reveal |

Request: `id`, `reveal_personal_emails=false` (work email only), `reveal_phone_number=false`. Ignored unless `match_confidence` is high or medium.

## Phone reveal → POST /api/v1/people/match with reveal_phone_number=true, poll_only=true (+8 credits if a mobile comes back)

1. Response gives `request_id_str` and `person.phone_enrichment.status`. Only `pending` continues; `skipped` or `not_attempted` means no number and no charge.
2. A queued job polls GET /api/v1/webhook_result/{request_id_str} (free). 404 RESULT_PENDING means wait `retry_after_seconds`. Stop on REQUEST_ID_UNKNOWN, ROUNDED, EXPIRED or INVALID.
3. From `webhook_result.people[0].phone_numbers[]`: first with `status_cd` "valid_number", `sanitized_number` (E.164). `dnc_status_cd` is kept so the calling rules can block Do Not Call numbers.

## sync (console status and balance) → free

- POST /api/v1/usage_stats/credit_usage_stats: `credit_usage_stats.lead_credit.left_over` is the balance (unified plan: phones draw on the same pool).
- POST /api/v1/usage_stats/api_usage_stats: per endpoint minute, hour and day use, shown as rate-limit use.

## Rate limits

Per endpoint, per team, three windows. Every response carries `x-minute-requests-left`, `x-hourly-requests-left`, `x-24-hour-requests-left`. When any reaches zero we hold calls until the window resets. A 429 gives `retry-after` (or 60 s for PLATFORM_RATE_LIMIT).
