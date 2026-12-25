# 0058. SMS metrics

- Status: Accepted (2026-12-24)
- Amends: [0009](0009-semantic-layer-and-query-api.md) (new catalog metrics for SMS, read from the
  email tables' `sms` rows), [0026](0026-email-rates-over-engaged-deliveries.md) (which left "whether
  SMS rates follow the email-rate rule" until an SMS source had data). Follows
  [0042](0042-never-blend-sources.md): each platform's SMS is its own source, and SMS is never added
  into the email metrics.
- Date: 2026-12-23

## Context

`wh.email_campaign_daily` and `wh.email_flow_daily` hold one row per day, message and
`send_channel`. Klaviyo has always loaded its SMS there as `send_channel` `sms` (and push as
`mobile_push`), and Omnisend now does too. Attentive would, if ADR 0055 is accepted.

But every email input reads only `send_channel = 'email'` (`packages/semantic/src/bindings.ts`,
`email`). So no metric reads the SMS rows: they're stored and never reported. For many Shopify
brands SMS is a top revenue channel, and a team on Klaviyo can't see its SMS clicks or attributed
orders in Backcast at all.

The rows already hold what SMS reports need, with two differences from email:

- **SMS has no opens.** A text message has no open to track, so an open rate means nothing for
  SMS, whatever a row's `opens` column holds.
- **Not every platform reports SMS deliveries.** Klaviyo and Omnisend report failures, so
  delivered is real. Attentive's feed has no SMS delivery event, and ADR 0055 proposes storing
  delivered as equal to sent there.

## Decision

1. **New inputs, read from the `sms` rows of both email tables**, summed over campaigns and flows
   as the email inputs are:

   | Input                  | Column             |
   | ---------------------- | ------------------ |
   | `sms_sent`             | `recipients`       |
   | `sms_delivered`        | `delivered`        |
   | `sms_failed`           | `bounced`          |
   | `sms_clicks`           | `clicks`           |
   | `sms_unsubscribes`     | `unsubscribes`     |
   | `sms_conversions`      | `conversions`      |
   | `sms_conversion_value` | `conversion_value` |

   Each is asked for by sourced key (`sms_clicks@klaviyo`). Their sources are the platforms whose
   connectors write `sms` rows: today `klaviyo` and `omnisend`, and `attentive` if ADR 0055 is
   built. Conversions bind only sources that attribute them, as the email conversions do.

2. **Rates, as ratios of sums:**
   - `sms_click_rate`: `sms_clicks` over `sms_delivered`;
   - `sms_unsubscribe_rate`: `sms_unsubscribes` over `sms_delivered`;
   - `sms_delivery_rate`: `sms_delivered` over `sms_sent`. This one binds only sources that report
     deliveries, so it has no Attentive source, and asking for it there answers no data rather
     than an always-100% rate.
   - No SMS open rate.
3. **Never added to email.** `email_clicks`, `click_rate` and the other email metrics keep reading
   `email` rows only. A team that wants clicks across email and SMS builds a custom metric
   (ADR 0045) from `email_clicks@klaviyo` and `sms_clicks@klaviyo`. It's the same source, so it
   carries no cross-source warning.
4. **Dimensions.** The email dimensions (`email.campaign`, `email.flow` and their ids) split the SMS
   metrics too, since the rows are in the same tables. They keep their names. A campaign in
   Klaviyo can send both email and SMS, and the same name splits both.
5. **Efforts.** Nothing changes: a campaign or flow is already one effort, whatever its channels,
   so a target on an effort can use SMS metrics.
6. **Push stays unread.** `mobile_push` rows have no metrics yet. Push is rarely reported, and its
   opens and clicks mean something different again. A later change can add push the same way.
7. **Where they show.** Like every catalog metric, the SMS metrics can be used in reports, targets,
   custom metrics, the API, MCP and the assistant. The Fields page's metric templates gain an SMS group, next
   to Email.

## Consequences

- Klaviyo's SMS, stored since the first sync, becomes reportable with no resync, and so does
  Omnisend's.
- Seven inputs and three rates join the catalog. The metric reference, OpenAPI and MCP tool docs
  are generated from it, as always.
- Email metrics don't change, so no existing report or target moves.
- A Klaviyo row with SMS and email for the same campaign shows as two rows by channel, as it's
  stored now.

## Open questions

Settled when accepted: the maintainer took every recommended answer below on December 24, 2026.
The build PRs make the checks these answers call for.

1. **Name the inputs `sms_*`?** Recommended: yes, as `email_*` names the email-only inputs.
   `delivered`, `opens` and `unsubscribes` are older unprefixed email names, and renaming them is
   out of scope here.
2. **Keep the `email.*` dimension names for SMS?** Recommended: yes, rather than adding
   `message.*` aliases. The docs page says they cover SMS.

## Amended at build

Built as decided, with both recommended answers: the inputs are named `sms_*`, and the `email.*`
dimensions keep their names and split SMS. No migration and no resync: the inputs read rows already
stored. The build settled what the decision left open this way:

1. **Bindings.** Each SMS input reads both email tables as the email inputs do, filtered to
   `send_channel = 'sms'`, with its sources narrowed to `klaviyo` and `omnisend` (`SMS_BY` in
   `packages/semantic/src/bindings.ts`). Omnisend's connector writes `sms` rows from its
   `messageChannel`, so it's bound. Conversions bind only sources in `CONVERSIONS_BY`, as email's
   do; both SMS sources attribute orders, so all seven inputs have both sources today. HubSpot and
   Mailchimp write only `email` rows, so asking for `sms_clicks@mailchimp` is refused as a source
   the metric doesn't have.
2. **Columns.** `sms_failed` reads `bounced`: Klaviyo's failed deliveries and Omnisend's `failed`
   count, which its connector stores there.
3. **Directions.** `sms_failed`, `sms_unsubscribes` and `sms_unsubscribe_rate` are down-is-good.
   The email `unsubscribes` input stays up-is-good, as it was; email metrics don't change.
4. **Delivery rate.** `sms_delivery_rate` reads `sms_delivered` over `sms_sent`, so its sources are
   the ones both parts share. A source that stores delivered equal to sent (Attentive, under
   ADR 0055) would need leaving out of this rate alone, since its click and unsubscribe rates still
   read delivered: the Attentive build adds that, as a rate-level source rule the catalog doesn't
   have yet.
5. **Where they show.** The metric reference's Email area is titled Email and SMS (its slug stays
   `email`). The OpenAPI document and the MCP server's tools read the catalog when they run, so
   neither changed. The Fields page's metric templates have an SMS group after Email: revenue per
   SMS delivered and SMS placed order rate, each for Klaviyo and for Omnisend. The report starters
   and the Fields preview's ranking of `email.*` values (by email recipients) are unchanged.
6. **Attentive (ADR 0055).** Its build added `attentive` to `SMS_BY` and the rate-level source rule
   item 4 called for: a rate's `notFrom` list in the catalog, honored by `metricSources`,
   `bareKeyReads` and the metric reference. `sms_delivery_rate` has `notFrom: ["attentive"]`, so
   asking for `sms_delivery_rate@attentive` is refused as a source the metric doesn't have, while
   Attentive's other SMS inputs and rates answer. The metric templates' SMS group still offers
   Klaviyo and Omnisend only. The rate's parts are read under keys of their own
   (`sms_delivered!attentive`, `sms_sent!attentive`), so a bare `sms_delivery_rate` leaves
   Attentive's connections out of both parts too.
