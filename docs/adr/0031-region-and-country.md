# 0031. Region and country

- Status: Accepted (2026-12-11)
- Amends: [0002](0002-warehouse.md) (a GA4 geography re-cut and location columns on the Shopify
  facts) and [0009](0009-semantic-layer-and-query-api.md) (`geo.country` and `geo.region` dimensions).
- Date: 2026-12-11
- Issue: [#230](https://github.com/Backcast-HQ/backcast/issues/230)

## Context

Reports can't show a map, because nothing in the warehouse says where anything happened. Agencies
put a map of states in most ecommerce and lead-gen reports: sessions by state, orders and sales by
state, paid sessions by state. Signal, the maintainer's current app, draws them today, and Backcast
has to match it.

### What Signal does

- A `geo` report module colors a map of US states (its only region set so far) by the first metric,
  split by a place dimension.
- GA4 is pulled at a separate geography grain (country and region, plus the session source
  dimensions), used only when a query names a place. City is a further grain, pulled only when a
  query asks for city, because it multiplies the rows.
- Shopify's billing province is the region and billing country the country. Province arrives as a
  full name ("California").

### What the sources give

- **GA4** has `countryId` (ISO 3166-1 alpha-2), `country` (an English name), `region` (an English
  subdivision name, "California") and `city`, all inferred from the visitor's IP address. There is no
  region code. Unknown places are `(not set)`. Geography is a re-cut of the sessions the property
  already lands by channel (ADR 0002 names it as one): the same sessions, split another way, and
  GA4's thresholding can make the cuts differ slightly from the totals.
- **Shopify** has the order's shipping and billing addresses (`MailingAddress`), each with
  `countryCodeV2` (ISO alpha-2), `provinceCode` ("CA") and `province` ("California", Shopify's own
  name for the zone), alongside the street, city, postal code, name and phone. Address fields are
  protected customer data: an app reads them only when the shop has granted it access to addresses.
  Orders of digital goods and many point-of-sale orders have no shipping address.
- **Ad platforms** report by region too (Google Ads geographic and user location views, Meta's
  region breakdown), each with its own targeting-versus-presence semantics.

### Customer data

AGENTS.md keeps Shopify customer data minimal: a hashed customer id and the attributes reports
need, no names or emails unless a feature needs them. An address is personal data. A state or
country on its own is not: it is shared by millions of people, can't be used to find or contact
anyone, and is what the reports need. City and postal code are finer and, joined to an order's
time and amount, narrow toward a household in small places; no report here needs them.

## Decision

Backcast gains two place dimensions, `geo.country` and `geo.region`, from GA4 and Shopify. Ad platforms
are out of scope for now.

### Values

- `geo.country` is the ISO 3166-1 alpha-2 code ("US"). The UI shows the name in the reader's locale
  (`Intl.DisplayNames`), so no country name is stored.
- `geo.region` is the English name of the state, province or other first-level subdivision, as the
  source names it ("California", "Ontario"). GA4 gives no code, and Shopify's `province` uses the
  same English names for the countries agencies map, so names are the one value both sources share.
  A region always lands with its country, and a region filter or map is read together with a
  `geo.country` filter: two countries' regions can share a name.
- An unknown place (GA4's `(not set)`, an order with no address) is null, which results show as
  "(not set)" like any other dimension.
- Nothing finer than a region is ever stored: no city, postal code or street, from either source.

### GA4

- A new stream, `geo_daily`, lands in a new re-cut table `wh.web_geo_daily`: per property day, by
  `countryId`, `region` and `sessionDefaultChannelGroup` (so paid sessions by state works, as in
  Signal), with the measures of `wh.web_sessions_daily` (sessions, engaged sessions, page views,
  key events, revenue in the property's currency, engagement seconds). Its measures are a subset of
  the totals table's, as ADR 0002 requires.
- It restates over the same trailing window as the other GA4 streams.

### Shopify

- The orders and sales streams each carry the order's location: `country_code` and `region` (the
  `province` name), plus `region_code` (`provinceCode`) for exact matching where a code is wanted.
  The shipping address is used, and the billing address when the order has no shipping address.
  Both land on `wh.shopify_orders` and `wh.shopify_sales`, so orders, sales and AOV split by place
  without a join, and a sale line always carries its order's place.
- The connector asks Shopify for exactly those three fields of each address, never the rest of
  `MailingAddress`. They are never hashed, since they aren't identifying, and never combined with
  anything finer.
- If the shop hasn't granted the app access to addresses, Shopify refuses the fields. The connector
  then loads orders without a place (null) and logs it on the run, rather than failing the sync:
  orders and sales stay right, only the map is empty. The Shopify docs say how to grant access.
- Orders loaded before this change have no place until they're synced again. A connection's next
  backfill fills them; the docs say so.

### Semantic layer

- `geo.country` and `geo.region` join `platform`, `campaign_name` and custom dimensions as
  dimensions a query can group and filter by (ADR 0009, 0014). They're catalog dimensions, defined
  once.
- **Names.** The keys are dotted, after the family of facts they split, as ADR 0032 names its
  breakdowns (`web.channel_group`, `search.query`). A custom dimension's key has no dot, so these
  can never collide with one: a brand may well have a custom dimension called `region` (a
  campaign's sales region, read from its name), and its saved reports keep meaning what they did.
  The family names the kind of fact, not the vendor, so another source can fill `geo.` later.
- Each binding declares its dimensions (ADR 0032). Shopify's bindings name their own tables'
  place columns. GA4's bindings name `wh.web_geo_daily` as their re-cut for `geo.country` and
  `geo.region`: they read it instead of `wh.web_sessions_daily` only when a query groups or filters
  by a place, never both, as ADR 0002 requires of a re-cut.
- An input with no place binding (ad spend, email, Search Console, and leads, which read GA4's key
  events by name) is left out of a place query with the existing `not_by_dimension` warning, as a
  campaign dimension does for GA4 today. A query can't mix a place with a campaign dimension: no
  table has both, so every input would be left out.
- Tenant isolation and RLS are unchanged: the new table carries `workspace_id` with the same
  policies as every `wh` table.

### Demo data

The demo generator gives its sessions and orders a spread of US states and a few countries, so a
demo map is never empty.

### The map

A report module, Map, colors US states by a metric split by `geo.region` with `geo.country` = US,
and a world map by `geo.country` if it's cheap to add. It uses ECharts with the shapes bundled, and has a
table alternative for screen readers. It follows the report modules' existing patterns (ADR 0019).

## Consequences

- Reports can show where sessions, orders and sales come from, by state and country.
- One more GA4 request per sync, and a table with roughly one row per property, day, place and
  channel group that has sessions: tens to a few thousand a day.
- The Shopify order and sales queries read two more small address objects per order; Shopify charges
  a little more query cost per page.
- Region names are only as consistent as the sources: GA4 and Shopify agree on US states and
  Canadian provinces, which is what the map draws. Elsewhere a region may differ in spelling between
  the two, and a combined table shows both.
- Location by city, by postal code and from ad platforms are not built. Each would need its own
  decision: city for the privacy reasons above, ad platforms because "where the ad was shown" and
  "where the visitor was" are different questions.
- Changing the warehouse schemas and catalog is a shared contract change, made here and nowhere
  else.

## Open questions

- None blocking. A later ADR can add ad platforms' regions if agencies ask for spend by state.
