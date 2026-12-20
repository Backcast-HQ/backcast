# 0049. Phone calls and form submissions from CallRail

- Status: Accepted (2026-12-19)
- Amends: [0002](0002-warehouse.md) (new `wh` tables `call_daily`, `form_submission_daily` and
  `call_trackers`), [0009](0009-semantic-layer-and-query-api.md) (new catalog metrics for calls
  and form submissions), [0013](0013-leads-are-chosen-key-events.md) (`leads` gains a CallRail
  source, `leads@callrail`, from outcomes the brand chooses, never added to `leads@ga4`). Follows
  [0042](0042-never-blend-sources.md) and [0045](0045-custom-metrics-replace-blends.md): CallRail
  is its own source, and [0028](0028-a-platforms-day-is-the-brands-day.md): calls carry
  timestamps, so they're counted on the brand's days.
- Date: 2026-12-18

## Context

Lead generation brands (home services, legal, medical, local businesses) count phone calls as a
key conversion, often their main one, and many run CallRail to give each channel its own tracking
number and to attribute web visitors' calls with a number swapped per session. CallRail also
captures form submissions on the same sites. Issue
[#348](https://github.com/Backcast-HQ/backcast/issues/348) asks for calls and form submissions by
source and campaign, as leads.

### What CallRail's API gives

Everything below is from CallRail's API v3 reference, [apidocs.callrail.com](https://apidocs.callrail.com/),
read on December 18, 2026.

- **Auth.** An API key sent as `Authorization: Token token="<key>"`. A key belongs to the CallRail
  user who made it and reaches only what that user can see. An admin can have CallRail support
  turn API access off or limit it to admins. The public reference documents no OAuth flow:
  integrations other than webhooks and custom ones "require authorization via OAuth/login", which
  CallRail arranges with partners, and the reference doesn't publish its endpoints or scopes.
- **Accounts and companies.** `GET /v3/a.json` lists the accounts a key reaches (`id`, `name`,
  `hipaa_account`, `numeric_id` by field selection). An account holds companies; an agency
  account holds one company per client. `GET /v3/a/{account_id}/companies.json` returns each
  company's `id`, `name`, `status` (`active` or `disabled`) and `time_zone`. Company ids are
  masked identifiers (changelog).
- **Calls.** `GET /v3/a/{account_id}/calls.json` lists calls, filtered by `company_id`,
  `tracker_id`, `start_date` and `end_date` (inclusive, ISO 8601 dates or date-times),
  `direction`, `answer_status`, `lead_status` and others, with offset pagination or, on this
  endpoint only, relative pagination (`relative_pagination=true`, `offset`, `per_page` up to 250).
  Each call has `id`, `start_time` (ISO 8601 with offset), `answered` (boolean), `duration`
  (seconds), `direction` (inbound or outbound), `voicemail` (boolean), and by field selection
  `first_call` (the caller's first call to the company), `call_type` (`abandonded` [sic],
  `answered`, `in_progress`, `missed`, `outbound`, `voicemail`, `voicemail_transcription`),
  `source` ("the marketing source that led to the phone call"), `medium` ("most commonly PPC,
  direct, or Organic"), `campaign`, `source_name` (the tracking number's name), `tracker_id`,
  `company_id`, `lead_status` (`good_lead`, `not_a_lead`, `previously_marked_good_lead` or null),
  `value` ("a number representing the monetary value of this call", typed integer in the response
  table though updates take `"1.00"`), `tags`, `utm_source`, `utm_medium`, `utm_campaign`,
  `utm_content`, `utm_term`, `gclid`, `fbclid`, `msclkid`, `keywords`, `landing_page_url`,
  `referrer_domain`, `device_type`, and `milestones` (`first_touch`, `lead_created`, `qualified`,
  `last_touch`, each with its own source, medium and campaign). The default fields always include
  `customer_phone_number` and `customer_name`, and `recording`. Transcripts, summaries and
  sentiment are a paid Conversation Intelligence add-on.
- **Calls change after they happen.** `PUT /v3/a/{account_id}/calls/{call_id}.json` sets
  `lead_status`, `value`, `tags`, `note`, `customer_name` and `spam`, so a team scoring calls days
  later changes what the same day reads. The reference shows no call delete endpoint.
- **Summaries.** `calls/summary.json` returns `total_calls`, `missed_calls`, `answered_calls`,
  `first_time_callers`, `average_duration` and `leads` ("calls that were marked as leads"), grouped
  by one of `source`, `tracker`, `keywords`, `campaign`, `referrer`, `landing_page` or `company`,
  over a whole date range, with no date grouping. `calls/timeseries.json` returns the same fields by
  `interval` (`hour`, `day`, `week`, `month`, `year`), capped at 200 points, with no grouping.
  `forms/summary.json` groups form submissions by source or campaign. Neither summary crosses two
  dimensions or splits by day and dimension together.
- **Form submissions.** `GET /v3/a/{account_id}/form_submissions.json` lists submissions,
  filtered by date range, `company_id`, `lead_status` and `tags`, with offset pagination. Each has
  `id`, `company_id`, `person_id`, `submitted_at` ("server time when the form was submitted";
  whether it carries an offset isn't stated), `first_form`, `source`, `medium` ("PPC or
  Organic"), `campaign`, `form_url`, `landing_page_url`, `referrer`, and by field selection
  `form_name`, `lead_status`, `value`, `tags`, `utm_source`, `utm_medium`, `utm_campaign` and
  `milestones`. `form_data`, `customer_name`, `customer_email` and `customer_phone_number` are
  default fields. No tracker id is documented on a submission, and `gclid` appears only inside an
  example landing page URL.
- **Trackers.** `GET /v3/a/{account_id}/trackers.json` returns each tracker's `id`, `name`,
  `type` (`source`, a number per channel, or `session`, a pool swapped per web visitor), `status`
  (`active` or `disabled`), `company`, `tracking_numbers` and `source` (for source trackers, a
  type such as `search`, `google_my_business`, `google_ad_extension`, `offline`, `direct` or
  `landing_params`). Deleting a tracker disables it.
- **Limits.** 1,000 requests an hour and 10,000 a day per CallRail account, shared by every
  integration on it, answered with 429 when spent. Calls, recordings, texts and form submissions
  are kept 25 months; a range reaching further back, `all_time` included, is refused.
- **Days.** "The CallRail API aligns all dates to the time zone specified within the account",
  and a `time_zone` parameter (default `user`, the key's user's zone) overrides it on the
  endpoints that take date filters. `start_time` carries its offset, so each call's instant is
  known exactly.
- **Webhooks** (`post_call_webhook`, `updated_call_webhook`, `form_captured_webhook`, signed with
  a key) exist. The worker doesn't receive webhooks, and the list endpoints cover everything here.

### Whether an existing table fits

- **`wh.crm_contact_daily` and `wh.crm_deals` (ADR 0022)** are HubSpot's CRM: a contact by
  lifecycle stage and original source, a deal by pipeline and amount. A call isn't a contact (one
  person calls three times; a call may never become a contact), it has no stage or pipeline, and
  its facts (answered, duration, first-time, tracking number) have no column there. Putting calls
  in as contacts would also make `crm_contacts@callrail` mean something different from
  `crm_contacts@hubspot` under one metric. No.
- **`wh.web_key_event_daily` (ADR 0013)** is GA4's key events, a re-cut of `web_sessions_daily`
  keyed by GA4's `channel_group` and `event_name`. CallRail has no channel group, and the table
  has no room for answered, duration, first-time, qualified or value. Writing calls there would
  also mean `leads` reads a GA4-shaped table filled by two providers, which only `provider` would
  tell apart. No. CallRail's own GA4 integration can send calls to GA4 as events; when it does,
  those land in `web_key_event_daily` as GA4 data, which is GA4's to report as `leads@ga4`.
- **`wh.custom_daily` (ADR 0015)** takes any sheet or file, and a team can export CallRail there
  today. It has no fixed meaning for answered or qualified, so nothing in the catalog binds to it.
  It stays the fallback for call tracking tools with no connector.

So calls and form submissions get their own tables, named for the subject, not the provider (ADR
0022's rule), so another call tracking provider can fill them under its own ADR.

## Decision

### One source, one connection per company

CallRail is one provider, `callrail`, with its own connector. A connection is one CallRail company
in one account: an agency account holds every client's company, and a brand reports on its own.
Backcast never adds CallRail's calls or forms to any other source's figures (GA4 key events,
HubSpot contacts, ad platforms' lead forms or offline conversions): a team that wants a total
across them builds a custom metric (ADR 0045).

### Auth: an API key, no workspace app

The connection stores a CallRail API key with envelope encryption (ADR 0006), as HubSpot's
service key is stored. No `platform_apps` kind is added: CallRail's public API has no OAuth flow
a workspace could register an app for. The setup page asks for a key made by a CallRail user who
can see the brand's company and recommends a reporting-role user scoped to it, since a key reaches
everything its user sees. On every run the connector checks that the stored account and company
are still visible to the key, and fails the run if not, so a replaced key from another account
never mixes two brands. The connector declares the API's limits (1,000 an hour, shared by every
connection on the same CallRail account) through the SDK's `rateLimit` with `sharedBy: "account"`.

### No personal data

The connector asks for only the fields it maps (by `fields`), and drops the default fields it
can't turn off (`customer_phone_number`, `customer_name`, `recording`, and on forms `form_data`,
`customer_email`) in memory, before anything reaches `raw`. No caller number, name, email,
`person_id`, recording, transcript, note, form field, click id, keyword or landing page URL lands
anywhere. Calls and submissions are counted per day in the connector and landed as counts, as
ADR 0022 settled for HubSpot contacts; no per-call record is kept. Transcripts and call summaries
are left out: they hold what callers said, they're a paid add-on, and no metric here needs them.

### Days

Calls and submissions carry timestamps, so they follow ADR 0028's exact path: a connection is
given the brand's reporting zone when it's made (as HubSpot's is, ADR 0022 amended item 3), each
call's `start_time` instant is bucketed into that zone in the connector, and `source_tz` is that
zone. Requests ask by `start_date` and `end_date` as date-times with offsets covering the window's
first and last brand days, so the account's zone doesn't move a day's edges. Form submissions are
bucketed the same way from `submitted_at`; if the connector PR finds it carries no offset, it's
read in the company's `time_zone` and the PR says so. Today's partial day is stored and, as
everywhere, reports show complete periods only.

### Tables

All in the `wh` contract, through a migration with up and down tests and tenant isolation tests.
Every table carries `workspace_id`, `connection_id`, RLS, grants on the parent, and `run_id`.

**`wh.call_daily`** (day), inbound calls only:

| Column                      | Type             | Notes                                                                        |
| --------------------------- | ---------------- | ---------------------------------------------------------------------------- |
| `date`                      | `date`           | the brand's day the call started                                             |
| `tracker_id`                | `text`           | the tracking number's tracker; name in `wh.call_trackers`                    |
| `source`                    | `text`           | CallRail's `source` as reported, `''` where unset                            |
| `medium`                    | `text`           | CallRail's `medium`, `''` where unset                                        |
| `campaign`                  | `text`           | CallRail's `campaign`, `''` where unset                                      |
| `source_tz`                 | `text`           | the connection's zone (the brand's)                                          |
| `calls`                     | `bigint`         | inbound calls, `> 0`                                                         |
| `answered_calls`            | `bigint`         | `answered` true                                                              |
| `voicemail_calls`           | `bigint`         | `voicemail` true                                                             |
| `first_time_calls`          | `bigint`         | `first_call` true                                                            |
| `answered_first_time_calls` | `bigint`         | both `answered` and `first_call` true                                        |
| `duration_seconds`          | `bigint`         | sum of `duration` over all calls                                             |
| `answered_duration_seconds` | `bigint`         | sum of `duration` over answered calls                                        |
| `good_lead_calls`           | `bigint`         | `lead_status` `good_lead`                                                    |
| `not_a_lead_calls`          | `bigint`         | `lead_status` `not_a_lead`                                                   |
| `call_value`                | `numeric(20, 6)` | sum of `value` over calls that have one; null where no call that day has one |
| `valued_calls`              | `bigint`         | calls with a `value`                                                         |
| `currency`                  | `char(3)`        | the connection's currency (open question 3); null when `call_value` is null  |

Key (`workspace_id`, `connection_id`, `date`, `tracker_id`, `source`, `medium`, `campaign`).
Checks: every count `>= 0`, `answered_first_time_calls <= answered_calls` and
`<= first_time_calls`, `answered_calls`, `voicemail_calls`, `first_time_calls`,
`good_lead_calls + not_a_lead_calls` and `valued_calls` each `<= calls`. Missed calls are
`calls - answered_calls`, computed, never stored. Unscored calls are what's left after good and
not-a-lead, and `previously_marked_good_lead` counts as neither. Outbound calls (`direction`
outbound) are left out: they're the team calling, not leads.

**`wh.form_submission_daily`** (day): key (`workspace_id`, `connection_id`, `date`, `form_name`,
`source`, `medium`, `campaign`), each `''` where unset, with `source_tz`, `submissions bigint > 0`,
`first_time_submissions`, `good_lead_submissions`, `not_a_lead_submissions`, `submission_value
numeric(20, 6)`, `valued_submissions` and `currency`, checked as above. `form_name` is CallRail's
name for a custom form, never a URL (a form URL can carry query strings with personal data).

**`wh.call_trackers`** (dimension): (`connection_id`, `tracker_id`), `name`, `type` (`source` or
`session`), `source_type` (CallRail's `source.type` for a source tracker, null for session),
`status`. Replaced whole each run, so a renamed number shows its new name on all history. Tracking
phone numbers aren't stored: the name is what reports show.

Both daily tables are partitioned by month on `date`.

**Restatement and backfill.** A team scores calls and sets values after the fact, and CallRail
can mark calls spam, so the daily tables are restated over ADR 0002's default 60 days by
delete-and-insert. A call scored after that stays as it was; the connector PR measures how late
scoring lands on a real account and, if 60 days misses much, proposes a longer window with that
evidence. Backfill reads CallRail's whole retention, 25 months; a request older than that is
refused, so the backfill starts at the first day CallRail still keeps. Calls are paged by
relative pagination at 250 a page, so a company taking 100,000 calls in 25 months backfills in
about 400 requests, inside one hour's allowance. A daily run reads 60 days of calls and forms and
the trackers: tens of requests for most companies.

**Why the list and not the summaries.** The summary endpoints group by one dimension over a whole
range, and the timeseries by day with no grouping, so neither gives calls by day and source and
campaign and tracker together. Counting from the call list does, from one stream, so every split
adds up to the day's total.

### Catalog

Every metric is asked for as `<metric>@callrail` (ADR 0042) and binds to the tables above.

| Metric                        | Kind                                                    | Direction |
| ----------------------------- | ------------------------------------------------------- | --------- |
| `calls`                       | sum of `calls`                                          | up        |
| `answered_calls`              | sum                                                     | up        |
| `missed_calls`                | sum of `calls - answered_calls`                         | down      |
| `voicemail_calls`             | sum                                                     | neutral   |
| `first_time_calls`            | sum                                                     | up        |
| `qualified_calls`             | sum of `good_lead_calls`                                | up        |
| `call_answer_rate`            | ratio `answered_calls / calls`                          | up        |
| `call_qualified_rate`         | ratio `qualified_calls / calls`                         | up        |
| `call_duration_seconds`       | input, sum of `answered_duration_seconds`               | neutral   |
| `average_call_duration`       | ratio `call_duration_seconds / answered_calls`, seconds | up        |
| `call_value`                  | sum, currency                                           | up        |
| `form_submissions`            | sum of `submissions`                                    | up        |
| `first_time_form_submissions` | sum                                                     | up        |
| `qualified_form_submissions`  | sum of `good_lead_submissions`                          | up        |
| `form_submission_value`       | sum, currency                                           | up        |

Each rate is a ratio of sums, never stored. The connector writes no row for a day with no calls.
As with `leads@ga4` (ADR 0013), a day the connection's syncs have made complete (on or before its
stream's `complete_through`) with no rows reads 0, and a day after it, or before the backfill's
first day, is no data. A run that reads zero calls across a window that held calls before is held
by ADR 0002's zero-row check, so a broken key doesn't turn into a run of zeros. Nullable figures
stay null where CallRail doesn't report them: `call_value` with no valued calls is null, never 0. `qualified_calls` counts only what the team marked
`good_lead` in CallRail; it isn't CallRail's summary `leads`, whose criteria the docs don't define.
`call_value` and `form_submission_value` are kept apart from `revenue`: a value a team types on a
call is not an order.

New query dimensions `call.source`, `call.medium`, `call.campaign`, `call.tracker` (by name) and
`call.tracker_type` read `call_daily`, and `form.name` with the same source, medium and campaign
reads `form_submission_daily`. Custom dimensions and lookups (ADR 0014, 0043) apply to them as to
any dimension (ADR 0044).

### Leads from CallRail, as their own source

`leads` keeps its meaning, the brand's chosen lead outcomes, and gains CallRail as a second
source beside GA4:

- A brand's lead settings gain a CallRail choice, stored on the brand as `lead_call_rule`, one of
  `none` (default), `all_calls`, `first_time_calls`, `answered_first_time_calls` or
  `qualified_calls`, and a `lead_forms` choice: `none`, `all_submissions`,
  `first_time_submissions` or `qualified_submissions`.
- `leads@callrail` is the chosen call count plus the chosen form count, both from CallRail. That
  adds two of CallRail's own tables, one source, as `leads@ga4` adds several GA4 events.
- With both `none`, `leads@callrail` is unbound with "no CallRail outcomes chosen as leads", as
  `leads@ga4` is with no events chosen.
- `leads@ga4` and `leads@callrail` are never added by Backcast. A custom metric that adds them
  carries the `attribution_overlap` warning: CallRail can send calls to GA4 as events, and the
  same form is often a GA4 key event, so the sum can count one lead twice. The warning's list of
  overlapping inputs gains `leads` across sources.

### Calls and ad campaigns

CallRail attributes each call to a source, medium and campaign (from the tracker, or for a session
tracker from the visit's UTMs and click ids), and can upload calls to Google Ads as offline
conversions. Backcast keeps both sides apart:

- CallRail's `campaign` is stored as the text CallRail reports. Nothing joins it to
  `wh.ad_campaigns`, matches it by name, or writes calls into ad facts. `gclid`, `fbclid` and
  `msclkid` are never stored.
- To see calls beside spend for the same campaign, a team groups both by a custom dimension or
  lookup over campaign names (ADR 0014, 0043): `spend@google-ads` and `calls@callrail` side by
  side, each from its source. A cost per call is a custom metric the team builds (ADR 0045);
  Backcast builds none.
- Calls Google Ads already counts through CallRail's upload are Google Ads conversions, read as
  `ad_conversions@google-ads` or a chosen lead action (`ad_leads@google-ads`, ADR 0032). They're
  Google's figure, not CallRail's, and are never reconciled with `calls@callrail`.

### Efforts

Calls and form submissions aren't efforts; they're outcomes. Trackers aren't discovered as
efforts either: a brand with a session pool and a number per channel would fill the unassigned
list ADR 0011 guards with phone numbers, not campaigns. A tracker for an offline campaign (a
billboard or radio number) can be linked to an effort by a person once `effort_links.object_type`
gains `call_tracker` with its UI; until then a team reads it with `call.tracker` (open question 4).

### Left out

- Per-call records, caller numbers and names, recordings, transcripts, summaries, sentiment,
  notes, form fields, `person_id`, tags (free text a team types, often with names in it).
- Keywords, landing pages, referrers, device and caller city, state and zip: high-cardinality or
  location detail no report here needs; each can come later as a dimension.
- `milestones` (first touch, lead created, qualified, last touch): the top-level source, medium
  and campaign are used (open question 2).
- Outbound calls, texts, CallRail's summary `leads` and `lead_score`, and webhooks.

## Consequences

- Lead generation brands get calls, answer rate, first-time callers and qualified calls by
  channel and campaign, and can choose CallRail outcomes as leads without them ever being summed
  with GA4's.
- Three new `wh` tables, provider-neutral, so another call tracking provider fills them under its
  own ADR.
- Counts, not records: no personal data, and a call scored after the 60-day window isn't
  reflected, which the connector PR measures.
- Backcast can't show cost per call on its own; it's the team's custom metric, which is the point
  of ADR 0042.
- Bring-your-own-key in every edition, with no workspace app and no review to wait for. A self-hoster
  makes a key in CallRail and pastes it.
- CallRail's hourly and daily allowance is shared with every other integration on the account, so
  a heavy Zapier or CRM sync can starve Backcast's runs; a 429 retries on the next run.
- No PRO code is involved.

## Alternatives considered

- **Reuse `wh.crm_contact_daily` or `wh.web_key_event_daily`.** Rejected above: neither has the
  columns, and both would give one metric two meanings.
- **The summary and timeseries endpoints.** Fewer rows read, but one dimension at a time and no
  day split, so source by campaign by day can't be had. Rejected.
- **A record per call (`wh.calls`).** Would allow any later cut and exact re-scoring, but keeps a
  row per caller and invites the caller's number back in. Counts were settled for HubSpot contacts
  for the same reason. Rejected.
- **Webhooks for live calls and score updates.** The worker receives no webhooks, and the list
  endpoints cover the same data on each run. Rejected for now.
- **`leads@callrail` as a separate metric (`call_leads`).** A second metric for "the brand's
  chosen leads" would split one idea in two. Under ADR 0042 the source already keeps GA4's and
  CallRail's apart, so `leads` with two sources says what it is. Rejected.
- **CallRail via the CSV or Sheets connector (ADR 0015).** Works today, with no fixed meaning for
  answered or qualified, so no catalog metric binds. Kept as the fallback.

## Open questions

Settled when accepted: the maintainer took every recommended answer below on December 19, 2026.
The connector PRs make the checks these answers call for.

1. **Spam calls.** The docs show a `spam` flag on update but not whether the list excludes calls
   marked spam. Recommended: the connector PR checks on a real account; if spam calls are listed,
   they're left out of every count.
2. **Which attribution.** The top-level `source`, `medium` and `campaign`, or a milestone's (first
   touch, lead created)? The docs don't define which touch the top-level fields are. Recommended:
   top-level fields, matching what CallRail's own reports show; first-touch can come later as
   separate dimensions if asked for.
3. **Currency of values.** CallRail gives `value` with no currency. Recommended: the connection
   takes a currency when it's made, defaulting to the brand's, stored on each row; values are
   converted when read like any other amount.
4. **Trackers as efforts.** Recommended: not discovered; add a `call_tracker` effort link type
   with its UI later, so an offline campaign's number can join its effort by hand.
5. **Partner OAuth for Cloud.** CallRail arranges OAuth with integration partners outside its
   public docs. Recommended: Cloud applies as a partner after the connector ships on API keys; a
   `callrail` app kind and an ADR amendment follow only if CallRail grants it.
6. **Form submission date filter and time zone.** The docs list "date range" filtering on forms
   without naming `start_date` and `end_date`, and call `submitted_at` "server time". Recommended:
   the connector PR checks both; if exact dates aren't accepted, it pages by `submitted_at`
   descending until it passes the window's start.

## Amended at build

Built as a stack: migration `0112_wh_calls` (0110 and 0111 are other changes'), the
`@backcast/connector-callrail` connector, the catalog metrics and bindings, and the connect flow
and lead settings in the app, labeled Beta. The build settled what the decision left open this way:

1. **Tables.** As decided. `tracker_id` may be `''` on `wh.call_daily` (a call CallRail names no
   tracker for), as source, medium and campaign are, so the key has no nulls. Beyond the counts'
   checks, `answered_duration_seconds <= duration_seconds`, and `call_value` (and
   `submission_value`) is null exactly when no call (or submission) that day has a value, and then
   so is `currency`. Values carry no sign check: CallRail's reference doesn't say a value can't be
   negative. Free text is capped (source and medium 200 characters, campaign 500, form name and
   tracker name 200). `wh.call_trackers` carries `run_id` and `updated_at`, as other dimensions do. By the maintainer's
   decision on 2026-12-20, `wh.call_daily` also counts `answered_first_time_calls` (calls both
   answered and from a first-time caller), now part of the table above, so the
   `answered_first_time_calls` lead rule has a count to read.
2. **Trackers.** `wh.call_trackers` is filled the way every other names table is: each call row
   carries its tracker's name, type, source type and status as CallRail lists them that run, and
   the load upserts them, so a rename shows on all history, and a restated older window never
   overwrites newer names. A tracker no call in the window came in on keeps the name and status it
   last had, rather than the table being replaced whole each run.
3. **Lead choices.** `brands.lead_call_rule` and `brands.lead_forms` are text with checks on the
   ADR's lists, `none` by default, in the same migration.
4. **Connector, unrecorded.** No CallRail key was available, so the fixtures are built by hand
   from the API v3 reference with made-up ids and figures, and every point the reference leaves
   open is listed in `packages/connectors/callrail/test/fixtures/README.md` for a recording from a
   real account to confirm. Open questions 1 and 6, and the 60-day window's measurement, wait on
   that recording; until then the connector is labeled Beta.
5. **Spam (answer 1).** Whether the call list leaves spam out isn't known without an account. The
   connector drops any call or submission carrying `spam: true`, which is right either way.
6. **Form submissions (answer 6).** Asked by `start_date` and `end_date` (date-times with the brand
   zone's offsets, as calls are) and `sort=submitted_at&order=desc`; the read stops at the first
   page that passes the window's first day and counts only submissions whose own time falls in the
   window, so it's right whether CallRail applies the dates or ignores them. A `submitted_at`
   without an offset is read in the company's `time_zone`.
7. **Config and currency (answer 3).** A connection's config is `accountId`, `companyId` and
   `currency`. The currency is the brand's reporting currency when the connection is made (the
   web's existing `brandCurrency` setup), stored on each valued row. There's no page to change it
   afterwards yet; a brand reporting in another currency than its calls' values reconnects.
8. **Retention.** Backfill plans 762 days, and each read cuts its window to the first day
   CallRail still keeps (25 months back from the connection's today, plus a day), so no request
   reaches past the retention CallRail refuses.
9. **Accounts.** `listAccounts` lists every company of every account the key reaches, named with
   its account when there's more than one and marked when disabled. The company is the
   connection's external account (`parentId` the CallRail account). `rateLimit` declares 16 a
   minute with `sharedBy: "account"`; the dispatcher doesn't act on `sharedBy` yet, and when it
   does, the external account it keys is the company, so two companies on one CallRail account
   would each count the budget as theirs. A 429 fails the run, which tries again on the next.
10. **Trackers per window.** Each call read lists the company's trackers (`company_id` filter) for
    their names and kinds; a call on a tracker not listed lands with no name.
11. **Breakdowns.** `call.source`, `call.medium` and `call.campaign` read both tables (CallRail's
    source, medium and campaign of a call or a submission), so `leads@callrail`, which adds the two,
    splits by them; `call.tracker` (the tracker's name, or its id where CallRail doesn't list it)
    and `call.tracker_type` read calls only, and `form.name` submissions only. A metric split by
    one its table lacks answers null with `not_by_dimension`. `''` reads as unset.
12. **Zero on synced days.** A new binding flag, `syncedDays`, marks the count bindings: a day from
    the stream's `backfilled_from` through its `complete_through`, per connection, reads 0 when it
    has no row, and every other day is no data, as decided. The value bindings (`call_value`,
    `form_submission_value`) don't carry it, and read only the rows that have a value.
13. **`call_duration_seconds`** is an internal input (the API answers it, pickers don't offer it),
    labeled Talk time, as GA4's engagement time is.
14. **Leads.** `leads` binds GA4's chosen events and CallRail's chosen outcomes together; CallRail's
    bindings name the provider, so a bare `leads` by `web.channel_group` still splits GA4's and
    leaves CallRail out with a warning. A sourced read (`leads@callrail`, `leads@ga4`) reads only its
    own source's bindings, and with nothing chosen for that source says so (`no CallRail outcomes
chosen as leads`, or the GA4 words as before), even when the other source has leads chosen.
    `SELF_CREDITED` gains `leads` for GA4 and CallRail, which gives a custom metric adding the two
    its `attribution_overlap` warning (the ADR's list of overlapping inputs), and a bare `leads`
    read of both the same warning. The starter Dashboard keeps `leads@ga4` for a brand with neither,
    and reads `leads@callrail` for a brand with CallRail alone.
15. **Answered first-time calls.** The decided table counted answered and first-time calls apart,
    so the `answered_first_time_calls` lead rule had nothing to read. By the maintainer's decision
    on 2026-12-20, `wh.call_daily` gained `answered_first_time_calls` (calls both answered and from
    a first-time caller, checked against both), now in the table above. The connector counts it,
    `leads@callrail` under that rule sums it like the other rules, and the Conversions page offers
    it. It's a lead rule's count only: no catalog metric reads it on its own.
16. **Connecting.** A pasted key, no sign-in: the setup takes the brand's zone and currency
    (`brandZone`, `brandCurrency`), and a company is picked from the list, never typed. A key whose
    user has no API access is refused at the check, in the app's fixed words.
17. **Lead settings.** The Conversions page's Leads half shows a **Leads from CallRail** card for a
    brand with a CallRail connection (or a choice saved before the connection went, so it can be
    cleared): one choice for calls (none, every inbound call, first-time callers, answered calls
    from first-time callers, calls marked Good lead) and one for form submissions (none, every one,
    a visitor's first, those marked Good lead), saved together by owners and admins.
