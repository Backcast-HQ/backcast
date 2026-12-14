# Google Sheets connector

Reads one tab of a Google spreadsheet through the Sheets API v4 (`sheets.googleapis.com`) into
daily rows.

## Stream

| Stream        | Grain | Key | Measures                       |
| ------------- | ----- | --- | ------------------------------ |
| `table_daily` | day   | key | the configured measure columns |

The config names the spreadsheet (`parseSpreadsheetId` finds the id in a pasted URL), an optional
A1 `range` (the whole first tab by default), the date column, dimension columns and measure
columns. Rows, header matching and cell reading are the CSV connector's; see its README.

Cells Sheets holds as numbers or dates arrive unformatted (dates as serial numbers), so their
display format doesn't matter. For numbers and dates typed as text, the spreadsheet's locale sets
the decimal mark and the day-month order (a German sheet reads `1.500` as 1500 and `03.12.2026`
as December 3); `decimalSeparator` and `dateOrder` in the config override it.

Days are the brand's reporting days. The stream re-reads the last 90 days on every sync, because
people correct hand-kept sheets for months afterwards. The rows land in `raw` only: there is no
warehouse table for custom data yet.

## Preview

`previewSheet(ctx, spreadsheetId, { tab, rows })` reads a tab's header row and up to `rows` rows
under it (50 by default) with a login's credentials, with the spreadsheet's title, its tabs and its
locale's number and date habits. The app uses it to show each column's values while a person maps
them before connecting. A tab the spreadsheet doesn't have is a `PermanentError`. `tabRange` quotes
a tab name as an A1 range, as the config's `range` takes it.

## Logins

A login is a Google OAuth grant with the `openid` and
`https://www.googleapis.com/auth/spreadsheets.readonly` scopes. Its credentials hold the OAuth
client id and secret with the refresh and access tokens. The login's identity is the Google
account id. `describeAccount` gives the spreadsheet's title and no zone: the days are the brand's.
