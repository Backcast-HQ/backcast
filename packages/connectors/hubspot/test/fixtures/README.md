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

## Assumed: live deal ids

The two `GET /crm/v3/objects/deals?limit=100` pages (ADR 0041) are **built by hand** in the shape
of the recorded deal searches: a `results` array of deals with `id`, the default `properties`
(`createdate`, `hs_lastmodifieddate`, `hs_object_id`, since none are asked for), `createdAt`,
`updatedAt` and `archived: false`, and `paging.next` with `after` and `link` on the first page.
Re-record them from a real portal, strip the ids and dates, and check the connector still passes.
