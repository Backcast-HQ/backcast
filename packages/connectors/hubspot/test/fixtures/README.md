# HubSpot fixtures

`recordings.json` holds every exchange the contract tests replay. Each lists the request it
answers (`method`, `url`, and fields its JSON body must equal). Every id, name and number is made
up (portal `4000001`, `Demo newsletter 1`).

## Assumed: marketing emails

The two `GET /marketing/v3/emails?limit=100&includeStats=true` pages are **built by hand from
HubSpot's Marketing Emails API (v3) reference**, not recorded from a live portal: no portal with
Marketing Hub was available when the stream was written. They follow the documented shape: a
`results` array of emails with `id`, `name`, `subject`, `state`, `type`, `publishDate` and
`stats.counters` (`sent`, `delivered`, `open`, `click`, `bounce`, `unsubscribed`, `spamreport`), and
`paging.next.after` for the next page. A draft carries no `publishDate` and empty counters; a
scheduled email carries a future `publishDate` and `sent` 0.

**Re-record them from a real portal** with Marketing Hub, strip ids, names and counts, and check the
connector still passes. That recording should also settle ADR 0026's open question: whether
`open` and `click` count people or events, and whether they follow the portal's bot filtering.
