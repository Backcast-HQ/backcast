# Attentive connector

Reads a brand's SMS and email results from Attentive's SFTP data feeds
(https://docs.attentive.com/pages/developer-guides/sftp-solution/attentive-sftp-data-feeds/), as
ADR 0055 decides: Attentive's API returns no campaign results, so the two CSV files it writes each
night to the brand's SFTP account are the only way to read them. Daily counts per message and
channel land in `wh.email_campaign_daily` and `wh.email_flow_daily`, with names in
`wh.email_campaigns` and `wh.email_flows`. Attentive is its own source (ADR 0042).

## Connecting

A login is the SFTP account Attentive sets up for the brand: `host` (with `:port` when it isn't
22), `username`, and a `password` or `privateKey`, plus an optional `hostKey` fingerprint
(`SHA256:...`, as `ssh-keygen -l` prints it) that pins the server's key. The connection's config is
the login's `account` (`username@host`) and the `currency` the feed's order values are in: the
brand's reporting currency, taken when connecting, as the feed names none. The connection takes the
brand's zone (`timeZone: null`): every event carries a UTC instant.

SFTP isn't HTTP, so `ctx.http` isn't used. `src/sftp.ts` holds the SFTP connection (ssh2) to the
connectors' egress policy (ADR 0040): an address written as the host must pass it, and a name is
resolved once, inside the socket's lookup, and refused unless every address it answers passes. The
connector reads files through an `OpenFeed`; `attentiveConnector(open)` takes a stand-in in tests.

## Files

Attentive writes `{attn_domain}_attentive_{file_type}_{YYYYMMDD}.csv` by 10:00 UTC each night and
deletes each after 30 days. `email_SMS` is General Events; `conversions` is Conversions. Every other
file is ignored. The connector looks in the account's `downloads` folder, or its home folder when it
has none.

Columns are found by their header names, in any order. Only these are read: `type`, `timestamp`,
`message_id`, `message_name`, `message_type`, `message_channel`, `subscription_channel`, and
`amount` or `total` (Conversions). The subscriber's `phone`, `email`, `client_id` and every other
column are skipped as each row is parsed, so they never reach a row, `raw` or a log.

## Streams

| Stream           | Grain | Table                  | Key                    | Window | Backfill |
| ---------------- | ----- | ---------------------- | ---------------------- | ------ | -------- |
| `campaign_daily` | day   | `email_campaign_daily` | messageId, sendChannel | 4 days | 30 days  |
| `journey_daily`  | day   | `email_flow_daily`     | messageId, sendChannel | 4 days | 30 days  |

`ONE_TIME` messages are campaigns, `AUTOMATED` ones journeys' messages; every other message type
(HELP replies, opt-out confirmations, transactional) is left out. Each event is counted on its day in
the connection's zone. A brand day can reach into the UTC days either side, so a window reads the
files dated a day before it to two days after it (covering either reading of a file's date: the day
its events happened, or the night it was written). A day that may reach back before the oldest
General Events file on the server is left out, so no day is reported from part of its events.

| Column                 | From                                                                            |
| ---------------------- | ------------------------------------------------------------------------------- |
| `recipients`           | `MESSAGE_RECEIPT` (texts), `EMAIL_PROCESSED` (emails)                           |
| `delivered`            | `EMAIL_DELIVERED`; for a text, its `recipients`: the feed has no delivery event |
| `bounced`              | `EMAIL_BOUNCE`, `EMAIL_HARD_BOUNCE`, `EMAIL_SOFT_BOUNCE`; 0 for texts           |
| `opens`                | `EMAIL_MESSAGE_OPENED`; 0 for texts                                             |
| `clicks`               | `MESSAGE_LINK_CLICK`                                                            |
| `unsubscribes`         | `SUBSCRIPTION_OPTED_OUT` (and its old name, `OPT_OUT`) naming the message       |
| `conversions`          | Conversions rows                                                                |
| `conversion_value`     | their `amount` (or `total`), summed                                             |
| `conversion_metric_id` | always `attentive_attributed_order`                                             |

`send_channel` is `sms` or `email`. Email events are email; a `MESSAGE_RECEIPT` is a text (one whose
channel column says email is skipped, as email sends are `EMAIL_PROCESSED`). A click, opt-out or
order takes the channel its `message_channel` or `subscription_channel` names (`TEXT` or `SMS`,
`EMAIL`); where neither does, the message's channel from its sends and email events in the files
read; and where those don't say either, `sms`.

Each read signs in, lists the folder, reads the files it needs, and signs out. Streams run about
every 6 hours (`everyHours`). A file never changes once written, so the 4-day window only picks up
new files, and days whose files are gone are never re-read: `raw` keeps them.

## Tests

The fixtures are built from Attentive's documented feed layout and its sample files, not taken from
an account: see `test/fixtures/README.md`. `test/sftp.test.ts` runs the SFTP transport against an
SFTP server in the test's process.
