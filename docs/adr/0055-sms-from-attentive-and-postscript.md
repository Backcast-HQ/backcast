# 0055. SMS from Attentive's data feeds, and why Postscript waits

- Status: Accepted (2026-12-24)
- Amends: [0002](0002-warehouse.md) (the email tables take a second SMS source, Attentive, with
  `send_channel` `sms` or `email`). Follows [0026](0026-email-rates-over-engaged-deliveries.md)
  (another platform's sends land in the email tables as their own source, with conversions that
  may be unknown), [0042](0042-never-blend-sources.md) (Attentive is its own source, never added
  to Klaviyo's SMS) and [0028](0028-a-platforms-day-is-the-brands-day.md) (events carry
  timestamps, so they're counted on the brand's days).
- Date: 2026-12-20
- Issues: [#330](https://github.com/Backcast-HQ/backcast/issues/330) (Attentive),
  [#331](https://github.com/Backcast-HQ/backcast/issues/331) (Postscript)

## Context

SMS is often one of a Shopify brand's top revenue channels. Klaviyo's SMS already lands in
`wh.email_campaign_daily` and `wh.email_flow_daily` as `send_channel` `sms`. Attentive and
Postscript, the two leading SMS platforms built for Shopify, show on Integrations as **No API yet**
(#474): when they were checked, neither's public API returned a campaign's or flow's results. This
ADR rechecks both and decides what Backcast can build.

Everything below is from the platforms' public developer docs, read on December 20, 2026.

### Attentive

- **API.** [docs.attentive.com](https://docs.attentive.com/) covers subscribers, custom events
  and attributes, eCommerce events, offers, catalog, segments, identity, privacy requests, bulk
  operations and a GraphQL beta. Its OAuth scopes are all write scopes (`events:write`,
  `ecommerce:write`, `subscriptions:write`, `attributes:write`, `privacy_requests:write`). No
  endpoint returns a campaign's or journey's sends, clicks, orders or revenue.
- **Webhooks.** `sms.sent`, `email.sent`, `sms.message_link_click`, `email.message_link_click`,
  `email.opened` and subscription events. A sent or click payload names the message (`id`,
  `type`) but carries no campaign or journey id, no order and no revenue. Webhooks also need a
  public address to post to, which a self-hosted install behind a firewall may not have, and they
  give no history.
- **SFTP data feeds.** Attentive writes two CSV files a night, by 10:00 UTC, to an SFTP account
  it sets up for the brand on request (through the brand's Customer Success or White Glove
  contact; it isn't self-serve):
  - **General Events**: one row per event, including `MESSAGE_RECEIPT` (a message sent to a
    subscriber), `MESSAGE_LINK_CLICK`, email delivery events (`EMAIL_DELIVERED`,
    `EMAIL_HARD_BOUNCE` and others) and `EMAIL_MESSAGE_OPENED`. Its fields include `type`,
    `timestamp`, `message_id`, `message_name`, `message_type` (`ONE_TIME` or `AUTOMATED`), the
    channel, `message_link_target`, and the subscriber's `phone` and `email`.
  - **Conversions**: one row per order Attentive attributes to a message, with `order_id`,
    `message_id`, `message_name`, `message_channel`, `timestamp`, `quantity`, `coupon` and the
    order's value.
  - Files are named `{attn_domain}_attentive_{file_type}_{date}.csv` and deleted after 30 days.
    The feed starts when the SFTP account is made, so there's no history before that.

  The docs don't name a campaign or journey id beyond `message_id`, don't say which attribution
  window the Conversions feed uses, and disagree on whether the order's value column is `total` or
  `amount`.

### Postscript

- **API.** [developers.postscript.io](https://developers.postscript.io/reference) covers
  subscribers (list, get, update), custom events sent in, and compliance (unsubscribe, redact). No
  campaign, automation, analytics or reporting endpoint.
- **Webhooks.** `shop.incoming_message`, `shop.subscriber.opt_in`, `shop.subscriber.opt_out` and
  `shop.email_collected`. Nothing for a message sent, clicked or ordered.
- **Exports.** None documented.
- **Access.** Since April 2022, a shop's own API key needs an enterprise plan; integration partners
  keep access on any plan.

## Decision

1. **Attentive is read from its SFTP data feeds**, as a connector package built through the
   connector SDK. A connection holds the SFTP host, username and a password or private key, which
   Attentive gives the brand. They're envelope-encrypted like any connector credential, and the
   connector reads only the two feeds' files from the account's downloads folder.
2. **No subscriber data lands.** The connector drops `phone`, `email` and `client_id` as it
   parses each row, before anything is written, `raw` included. `raw` keeps each file's rows
   without them, so a day can be replayed after Attentive deletes the file.
3. **Into the email tables, as Attentive's own source.** A `ONE_TIME` message is a campaign in
   `wh.email_campaigns` and `wh.email_campaign_daily`; an `AUTOMATED` message is a flow in
   `wh.email_flows` and `wh.email_flow_daily`. The message id is the campaign or flow id and its
   name the name. `send_channel` is `sms` or `email`, from the row's channel. Rows are counted on
   the brand's day from each event's timestamp. Per message, day and channel:
   - `recipients`: `MESSAGE_RECEIPT` events;
   - `delivered`: `EMAIL_DELIVERED` for email; for SMS, which has no delivery event in the feed,
     the same as `recipients`, so delivery rates aren't read for Attentive SMS;
   - `bounced`: email bounce events, 0 for SMS;
   - `opens`: `EMAIL_MESSAGE_OPENED`, 0 for SMS;
   - `clicks`: `MESSAGE_LINK_CLICK`;
   - `unsubscribes`: unsubscribe events tied to the message, where the feed has them, else 0;
   - `conversions` and `conversion_value`: the Conversions feed's orders and their summed value,
     on the order's day, with `conversion_metric_id` `attentive_attributed_order`. The value is in
     the currency of the brand's Attentive account, which the connection asks for, since the feed
     doesn't carry one.
4. **Restatement.** Each nightly file holds one day's events and never changes, so a sync reads the
   files it hasn't read yet and rebuilds those days from `raw`. Backfill reaches back only as far
   as the files Attentive still holds (30 days) or the connection's first file, whichever is
   later. The connection's page says so.
5. **Metrics.** No new catalog metrics. Attentive's rows are read by the existing email metrics
   with the source `attentive` (`email_clicks@attentive` and so on). The SMS rate rule waits for
   real data, as ADR 0026 left it.
6. **Postscript stays No API yet.** Nothing in its public API or webhooks returns sends, clicks,
   orders or revenue, and it has no export. Its Integrations row and #331 stay as they are. If
   Postscript publishes reporting, or a partner program that returns campaign results, a new ADR
   picks it up.
7. **Not built: webhooks.** Neither platform's webhooks carry a campaign, an order or revenue, and
   they need a public address and give no history.

## Consequences

- Brands on Attentive get their SMS and email campaign and journey results by message, next to
  Klaviyo's, never added together.
- The brand has to ask Attentive for an SFTP account before connecting, so Attentive's
  Integrations row changes from **No API yet** to a connector whose setup page says how.
- A new connection starts with at most 30 days of history.
- The connector needs an SFTP client dependency in its own package. The connector SDK doesn't
  change: the connector fetches files the way the CSV connector fetches a link.
- Attentive stays in beta until a real account's files confirm the column names in item 3, and the
  contract tests use stripped files from the demo generator until then.
- A message is the finest grain, and nothing groups a campaign's several messages (an A/B test, a
  resend) into one campaign or a journey's messages into one journey, since the feed names neither.

## Open questions

Settled when accepted: the maintainer took every recommended answer below on December 24, 2026.
The build PRs make the checks these answers call for.

1. **Build Attentive from the feed at all?** Recommended: yes. It's the only route to Attentive's
   results, and the setup cost (asking Attentive for SFTP) falls on brands that want it.
2. **SMS `delivered` as recipients?** Recommended: yes, so the email tables' not-null columns hold
   and the sends still count, with delivery rates not read for Attentive SMS. The other choice is
   making `delivered` nullable, which changes the tables for every source.
3. **Campaigns by message?** Recommended: yes for now, and revisit if a real file names the
   campaign or journey (the docs hint at `campaign_name` and `parent_message_name` columns but
   don't confirm them).
4. **Postscript subscriber growth from webhooks?** Recommended: no. Opt-ins and opt-outs could
   count list growth, but only from the day a webhook is set up, and only on installs with a public
   address.
