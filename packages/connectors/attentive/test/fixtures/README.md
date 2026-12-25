# Attentive fixtures

`feed/` is **built from Attentive's documented SFTP data feed layout**
(https://docs.attentive.com/pages/developer-guides/sftp-solution/attentive-sftp-data-feeds/, read
December 24, 2026) and its two sample files, not taken from an account: no Attentive SFTP account
was available when the connector was written. A short generator script kept outside the repo
built them; edit the files directly for small changes.

Every value is made up. The account's Attentive domain is `examplestore`. The subscribers'
`phone` (`1555000xxxx`, the fictional 555 range), `email` (`subscriberxxxx@example.com`),
`client_id`, `visitor_id`, `subscriber_id` and `uuid` are obviously fake, and are there so the
tests can show they're dropped: none of them may reach a row or a log.

It holds, for 2026-12-08 to 2026-12-19, one General Events file
(`examplestore_attentive_email_SMS_YYYYMMDD.csv`, every documented column, in the documented order)
and one Conversions file (`examplestore_attentive_conversions_YYYYMMDD.csv`) a day:

- `9100` "Example welcome text", `AUTOMATED`: two texts a day, at 06:30 UTC (the evening before, in
  Denver) and 20:00 UTC, a click each day naming `TEXT`, and an order every third day;
- `9200` "Example cart reminder", `AUTOMATED`: an email every other day, delivered and opened, with
  an order naming `EMAIL`;
- `9001` "Example weekend sale", `ONE_TIME`, 2026-12-12: four texts, a click naming `TEXT`, a click
  naming no channel, an opt-out, and two orders;
- `9002` "Example gift guide", `ONE_TIME`, 2026-12-18: three emails processed, two delivered, one
  bounced, two opens, a click naming `EMAIL`, a click naming no channel, and an order;
- `9003` "Example last call", `ONE_TIME`, 2026-12-19: two texts and a click, with a message text
  holding a comma, quotes and a line break;
- rows no count reads, every day: a `HELP` reply, a receipt with no message, a product view and a
  sign-up.

The 2026-12-16 Conversions file names the order value `total`; the others, `amount`. A
`subscribers` file and `notes.txt` sit beside them and must be ignored.

## What the docs leave open, and these fixtures assume

A real account's files must confirm each of these before the Beta label comes off:

1. A file's date is the UTC day of its events, or the night it was written: the connector reads a
   wide enough span of files to count either way.
2. `timestamp` is UTC: `2020-04-10T21:55:00+00:00` in General Events and `2021-03-30T00:09:07` (no
   offset) in Conversions, as the docs show; the sample Conversions file's `7/27/22 0:06` is read as
   UTC too.
3. `MESSAGE_RECEIPT` is a text sent, and an email's sends are `EMAIL_PROCESSED`.
4. A click's channel is in `message_channel` or `subscription_channel` (`TEXT` or `EMAIL`), when
   either is there.
5. Conversions rows carry `message_type` and, where the docs list it, `message_channel`.
6. The order value is in `amount` (the docs' Conversions columns and the sample) or `total`.
7. `SUBSCRIPTION_OPTED_OUT` rows name the message that prompted them, where they have one.
8. The folder is `downloads`, or the account's home folder.
