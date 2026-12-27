# 0062. Queries across brands for plugins

- Status: Accepted (2026-12-27)
- Extends: [0009](0009-semantic-layer-and-query-api.md) (a query may answer in a currency the
  reader names, and with a ratio's parts), [0017](0017-plugin-host-services.md) (two core services).
- Bound by: [0042](0042-never-blend-sources.md), [0002](0002-warehouse.md),
  [0011](0011-engagements-and-efforts.md)
- Date: 2026-12-27

## Context

CR-31. A host that shows a team all of its brands side by side needs numbers for many brands at
once. Every query covers one brand, plugins can't run one, each answer comes in its brand's own
currency, and which metrics and sources a brand's Overview shows is decided inside the web app. A
plugin that works these out itself would show numbers that differ from the brand's own page.

## Decision

### 1. Side by side, never added up

Every answer is one row per brand. The core never totals across brands, and never across sources
(ADR 0042). It says what a total would be right for and gives the parts, and stops there.

- Every metric asked for names its one source, or is a brand's custom metric. A bare key is refused.
- `additive` says whether the same metric, from the same source and in one currency, may be added
  across brands. It's read from the catalog as it stands: an input summed over days (`sum`) and
  marked additive. Reach, distinct people, running totals, levels and other snapshots, and every
  ratio aren't. No field is added to the catalog. It's the test that decides whether a target is
  paced, so there is one.
- A ratio comes with its numerator and denominator, each summed exactly as the ratio read them
  (paired rows included), converted first. `additive` on the parts says whether both may be added.
  A total ratio is the sum of numerators over the sum of denominators, never a mean of ratios.

### 2. A currency the reader names

`currency` converts each amount from the currency it's stored in to the one asked for, at its own
day's rate, exactly as it would to the brand's. It doesn't pass through the brand's currency. A day
with no rate makes the value null with a `missing_fx_rate` warning, never a partial sum.

A plain number in a custom metric is in no stated currency. Scaling an amount by one is fine
(`spend × 1.2`); adding one to an amount, or making one (`orders × 12.5`), can't be converted, so
such a metric is refused in any currency but the brand's own.

The option is the semantic layer's, not the public query API's: `/v1/query` is unchanged.

### 3. The services

`core.query.run`, `core.query.portfolio` and `core.goals.progress` name a workspace and a user.

- Everything runs as `backcast_app` through `withMember`, in a transaction that checks the user is a
  member. Whatever narrows what a member may see applies here with no change.
- A brand the user can't see, one that's archived, one in another workspace and an id that names
  nothing are all left out, without a word. A user who isn't a member gets no brands.
- Each brand is read on its own reporting days, through its own last complete day.
- `reader` decides which targets come back, `shared` by default, as everywhere else.
- They only read, so a read-only workspace is no different. They run outside a request, so there's
  no operate-as session to consider: a host serving a page asks `sessions.current()` itself.

### 4. The Overview for many brands

`portfolioRows(tx, …)` in `@backcast/semantic`, and `core.query.portfolio(…)`, answer a row per
brand in one published shape, `PortfolioBrand`. The tiles are the Overview's headline numbers for
the brand's kind of business and its sources, built by the code that builds the Dashboard starter
and read by the same requests, so a value is the brand page's for the same days. A metric with
several sources is a tile per source: the core never picks one or adds them. Every tile has a
`source`, and every target its `sources`, so a reader totaling by metric can keep sources apart, as
ADR 0042 requires of anything Backcast shows.

Targets are those of the engagements running in the days, read by the code behind the brand page's
targets, which moves from the web app to the semantic layer. `pace` is the value so far over what a
straight line expects by then, null where the brand page has no pace: a rate, a level, an open-ended
run. In another currency, a target and its value are both converted at one rate, that of the last day
measured, so the pace doesn't move with the exchange rate.

Null means no data, so a value missing for want of an exchange rate says so in the row itself: each
row has `problems`, empty when there are none, naming the rates and what each took with it.

### 5. Bounds

One Postgres serves the app and these. A call covers at most `MAX_BRANDS_PER_CALL` brands (200) and
is refused past that, never cut short. A plugin's calls share a few transactions at a time per
process, each statement has a timeout, and brands not started when a call's time is up are answered
as timed out. `portfolioRows` runs in the caller's one transaction, so a brand after a brand, under
the caller's own timeouts.

One brand's failure isn't the others'. `query.run` and `goals.progress` answer that brand with a
reason. In a portfolio such a brand has no row: without `onFailed` the call rejects, rather than
leave a brand out in silence; with it, the brand is left out and the callback is told. The text of
an unexpected error goes to nobody: its class is logged.

## Consequences

- A host shows what the brand page shows, and can total only what may be totaled.
- `@backcast/semantic` depends on `@backcast/goals` and `@backcast/reporting`, neither of which
  depends on it. Target progress, metric names and the starters' sources move there from the web
  app, which keeps using them.
- `PortfolioBrand` is a contract with a host: changes to it are additive.
- A brand whose team edited its Dashboard still has the standard headline here: the portfolio needs
  the same tiles for every brand.

## Amended at build

- `PortfolioBrand` is wider than CR-31 asked for, so it can't mislead: a tile has a `source` and a
  target its `sources`, `direction` can be `neutral` (spend, as the catalog says), `unit` can be
  `seconds`, and each row has `problems`. `metric` and `source.key` together are unique in a brand:
  a provider's accounts are one source, and a headline number is never read from a sheet.
- Its metrics are those CR-31 names. The other headline numbers (sessions, click-through rate) are
  read with them, so every value stops at the day the page's does, and left out.
- It has room for `roas`, `cpl` and `conversion_rate` tiles that no brand has: the first two divide
  one source by another, so the Overview has none (ADR 0042), and the last isn't one of its headline
  numbers. A team that wants one builds a custom metric and asks `query.run` for it.
- A problem names the tiles, and which of `value` and `previous`, that are null for want of a rate,
  and the targets, `leftOut` when the target itself had none. `goals.progress` says the same of a
  target in `missingRates`, and names its `sources`.
- A target's label is its metric, with its source, and its engagement's name. In a run with no end,
  `endsOn` is the last day asked for in a portfolio, and null in `goals.progress`.
- `portfolioRows` takes `brandIds`, `reader` and `onFailed` beside what CR-31 asked for, and checks
  that the user is a member of the transaction's workspace.
- A custom metric whose last step divides two metrics has parts too. One multiplied after that, such
  as a share times 100, has none, so it can't be totaled.
- The bounds as built: three brands at a time per plugin and process, 10 seconds a statement, 60
  seconds before a brand not started is given up on.
- **Scopes and clients** (ADR 0060). Someone held to some brands gets those. A client gets theirs too,
  since these are the numbers they read in the app, in a read-only transaction and with shared
  targets whatever `reader` asks for: `readerFor` decides, and row level security hides internal ones
  besides. `portfolioRows` refuses a transaction that isn't `withMember`'s for that user, with an
  error, since in any other nothing holds the answer to their brands.
