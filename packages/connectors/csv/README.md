# CSV connector

Reads a CSV file from a URL into daily rows, and holds the table parsers the Google Sheets
connector shares: header matching, date reading and number reading.

## Stream

| Stream        | Grain | Key | Measures                       |
| ------------- | ----- | --- | ------------------------------ |
| `table_daily` | day   | key | the configured measure columns |

The config names the date column, up to 20 dimension columns and up to 50 measure columns.
Headers match without case, spaces or punctuation, so `Spend ($)` matches `spend`. Each row
carries its dimensions and measures as maps; `key` is the dimension values joined, so a date's
rows can be told apart. Rows with the same date and dimensions are summed.

Days are the brand's reporting days: a file has no zone of its own. The stream re-reads the last
90 days on every sync, because people correct hand-kept tables for months afterwards. The rows
land in `raw` only: there is no warehouse table for custom data yet.

## Reading cells

- **Blank is null, never zero.** A measure cell that holds something other than a number (`n/a`,
  a note) is also null, and the sync logs how many there were.
- **Dates**: ISO (`2026-12-01`, with or without a time), `20261201`, `2026/12/01`, `01.12.2026`
  (always day first), English month names (`Dec 1, 2026`, `1 December 2026`), spreadsheet serial
  numbers, and `12/1/2026` in the order `dateOrder` sets (`mdy` by default, or `dmy`). An
  impossible date is not a date. Rows without a readable date are left out and counted in the log.
- **Numbers** are exact decimals. Currency symbols and codes, thousands separators (commas, dots,
  spaces, apostrophes), a percent sign (`12%` is `0.12`), a minus sign and accounting parentheses
  all read. `decimalSeparator` (`.` by default, or `,`) settles a lone separator only where it
  could be either: with `.`, `1,234` is 1234 and `12,5` is 12.5; with `,`, `1.500` is 1500.
- **CSV text** follows RFC 4180: quoted fields, doubled quotes, line breaks inside quotes, any line
  ending, a byte order mark. The delimiter is the one the header line uses most (comma, semicolon,
  tab or pipe) unless `delimiter` is set.

## Logins

A public file needs no credentials. For a file behind a login, the credentials hold the
`authorization` header value to send. Never put a secret in the URL: the URL is the connection's
id and is shown. Files over 50 MB are refused. Text is UTF-8, or Windows-1252 (what Excel on Windows
saves) when it isn't valid UTF-8.

The URL must be https and name a public host: loopback, private and link-local addresses,
single-label names (such as a Compose service) and local suffixes (`.internal`, `.local`) are
refused, on the first request and on every redirect (five at most). The login header goes only to
the host configured.

Every request goes out through `ctx.http`, which the platform builds from the connector SDK's
`guardedHttp` (`@backcast/connectors-sdk/egress`, ADR 0040): it checks the address each connection
actually goes to, refuses anything that isn't public or is a cloud metadata address, and hands the
socket only the addresses it checked, so a name that rebinds can't reach anything else. `refuseUrl`
above only gives a person an early reason in words they can act on. Addresses a self-hoster lists
in `BACKCAST_EGRESS_ALLOW` may be reached too, and names aren't then refused for looking local;
https is still required.
