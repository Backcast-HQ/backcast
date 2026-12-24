# Mailchimp fixtures

`recordings.json` is **built by hand from Mailchimp's public Marketing API reference**
(https://mailchimp.com/developer/marketing/api/ and its OpenAPI definition), not recorded from a
live account: no Mailchimp account was available when the connector was written. Every id, name
and figure is made up: the account `0a0a0a0a0a0a0a0a0a0a0a0a0` "Example Outfitters", the store
`example-store-1`, the audience `1a1a1a1a1a` and the campaigns `c000000001` to `c000000007`. The
key the tests use is all zeros on the `us21` data center, joined at run time.

It holds:

- the API root (`GET /3.0/`), with the owner's made-up name, email and address, so tests can check
  none of them lands;
- one connected Shopify store (`GET /3.0/ecommerce/stores`) in USD;
- seven campaign reports (`GET /3.0/reports`): a regular campaign with ecommerce, timeseries and
  proxy-excluded opens; an A/B test sent just before midnight in New York; an RSS campaign and an
  automation email, which the connector leaves out; a plain-text campaign that sent to no one; a
  multivariate campaign from September, reached only by backfill; and a regular campaign with no
  bounces or ecommerce object yet.

`test/replay.ts` answers the connector's requests as Mailchimp's server would, as these fixtures
assume.

## What the reference leaves open, and these fixtures assume

A recording from a real account must confirm each of these (ADR 0026, "Amended at build"):

1. `since_send_time` is inclusive and `before_send_time` exclusive, and both take an offset.
2. `GET /reports` lists every sent campaign whatever its type, though its `type` filter names only
   `regular`, `plaintext`, `absplit`, `rss` and `variate`; and an RSS campaign's report is its
   whole run, not one send (so it's left out). If each RSS send has its own report, it can load.
3. An A/B test's and a multivariate campaign's report covers all of its sends.
4. `emails_sent` counts bounces, so delivered is `emails_sent` less hard bounces, soft bounces and
   syntax errors: Mailchimp's "successful deliveries", which its `open_rate` divides by.
5. `opens_total` includes Apple Mail Privacy Protection and other proxy opens (the report also has
   `proxy_excluded_opens`).
6. A report may leave out `bounces` or `ecommerce` before anything has happened: none yet.
7. With a connected store, `ecommerce.total_spent` is the attributed orders' totals with nothing
   taken off, in `ecommerce.currency_code`.
8. An API key is accepted as a bearer token on `https://<dc>.api.mailchimp.com/3.0`.
