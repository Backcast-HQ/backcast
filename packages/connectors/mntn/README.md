# MNTN connector

Reads daily streaming TV (CTV) campaign performance from MNTN's Reporting API 3.0
(https://api3.mountain.com/docs), per day in the advertiser's time zone and currency.

## Connecting

A login is one advertiser's API key, from **My Account > API** in MNTN. A key reaches exactly one
advertiser, so the login has no identity key: the core fingerprints the key (ADR 0010). Reports are
`POST /apidata` with the key in the JSON body, so it's never in a URL. `GET /apilist` has no POST
form: its one call per run carries the key as a query parameter. Neither is ever logged, and every
error message has the key cut out (MNTN's own error detail can quote its start).

A connection's config is the `advertiserId`. Listing and every check read `AdvertiserInfo.ID`,
`Name`, `Currency` and `TimeZone` for the key; a key that reaches no advertiser or several fails
as permanent, and one whose advertiser isn't the configured one as lost access. The zone is kept
when it's an IANA name; a US abbreviation or Windows name (`EST`, `Pacific Standard Time`) is read
as the zone it means, and anything else leaves the account with no zone, so its days are UTC. A
blank currency is US dollars.

## Streams

| Stream                       | Grain | Key          | Notes                                                                                               |
| ---------------------------- | ----- | ------------ | --------------------------------------------------------------------------------------------------- |
| `campaign_performance_daily` | day   | `campaignId` | `Graph.Day` by `CampaignInfo.ID`, with its name: spend, impressions and the optional columns below. |

Every run reads `/apilist` once and asks only for the columns this advertiser is offered.
`Graph.Day`, `CampaignInfo.ID`, `CampaignInfo.Name`, `Graph.Impressions` and `Graph.Spend` are
required: a list without one fails the run. Each optional column not offered is null on every row:

| Row field                                                                                                    | MNTN column                                                    | In `wh`                                    |
| ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------- | ------------------------------------------ |
| `clicks`                                                                                                     | `Graph.Clicks`                                                 | `clicks`, null when not offered (ADR 0051) |
| `conversions`, `conversionsValue`                                                                            | `Graph.Conversions`, `Graph.OrderValue` (First Touch)          | `conversions`, `conversions_value`         |
| `viewThroughConversions`                                                                                     | `Graph.ViewConversions`                                        | `view_through_conversions`                 |
| `videoP25` to `videoP100`                                                                                    | `Graph.Vast25Completion` to `Graph.Vast100Completion` (counts) | `video_p25` to `video_p100`                |
| `visits`, `lastTouchConversions`, `lastTouchConversionsValue`, `lastTouchViewConversions`, `lastTouchVisits` | `Graph.Visits` and the Last Touch columns                      | raw only                                   |

Each window is read in spans of at most 31 days, paged by `limit` and `offset` (5,000 rows a page)
and sorted by day and campaign so pages don't shift. Nothing before January 1, 2023, where API
3.0's history starts, is asked for. A campaign-day MNTN splits is summed. A row outside the span
asked for, an answer with no list of rows and a value that isn't a number each fail the run rather
than be read. Data lands about 36 hours after a day ends, so the stream lags a day; verified
visits and conversions keep landing inside the attribution window, so it re-reads 30 days.

## Errors

401 asks for a new key. 403 is lost access, 429 a rate limit, 5xx and 408 transient, and anything
else (400 for a column MNTN doesn't know, 413 for a query too big) permanent.
