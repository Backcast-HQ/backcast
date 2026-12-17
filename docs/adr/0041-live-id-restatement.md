# 0041. Restate a record stream against its live ids

- Status: Accepted (2026-12-14)
- Amends: [0002](0002-warehouse.md) (a group-restated stream can also delete the groups the
  platform no longer has) and [0022](0022-organic-local-merchant-crm-seo-facts.md) ("Amended at
  build" item 4: HubSpot deals are reconciled weekly against HubSpot's live deal ids).
- Date: 2026-12-14
- Issue: [#98](https://github.com/Backcast-HQ/backcast/issues/98)

## Context

A record stream with `restateBy` (ADR 0002) replaces whole groups: the read returns every row of
each group that changed in the window, and the load deletes and reinserts exactly those groups in
`raw.records` (by `group_key`) and in the stream's wh table (by the mapping's `group` column,
`packages/warehouse/src/groups.ts`). A group the read doesn't mention is untouched, so an empty
read deletes nothing and the runner skips ADR 0002's zero-row check for these streams
(`packages/connectors-sdk/src/runner.ts`).

That makes a deletion visible only when the connector reports it. HubSpot's deals stream does so
with tombstones: each sync pages the CRM's archived list and emits a `deleted: true` row for each
archived deal, which the mapping turns into no wh rows (`packages/connectors/hubspot/src/index.ts`,
`packages/warehouse/src/mappings/hubspot.ts`). The archived list has two gaps:

- **It keeps about 90 days.** A deal deleted while the connection was paused, failing or without a
  working login for longer than that never shows up.
- **It leaves out permanent (GDPR) deletes** entirely.

Either way the deal stays in `wh.crm_deals` and keeps counting in `deals_created`, `deals_won`,
`won_revenue` and the rest. The HubSpot docs page says so ("Deleted deals" under Limits).

Things the design has to respect:

- **Retention keeps deals whole.** `wh.crm_deals` is in `KEPT_WHOLE` (ADR 0025, ADR 0022 item 6).
  A deal's raw row is dated by its last change, so with a raw limit set, a deal that hasn't changed
  in years can have a wh row and no raw row. The set of groups Backcast holds is the union of raw's
  and wh's.
- **Runs serialize per connection.** pg-boss never runs two `sync.connection` jobs of one
  connection (ADR 0008), and each run is recorded in `sync_runs` (#323). Raw loads take an advisory
  lock per connection and stream, wh group loads one per connection and table.
- **Transactions stay short.** A listing is many platform calls over minutes. Holding a transaction
  (or a pooled connection's temp table) open across them would pin a connection and hold back
  vacuum. The database helpers hand out a pooled connection per `withWorkspace` call, so a temp
  table made in one call isn't there in the next.
- **Sizes.** HubSpot's list endpoint (`/crm/v3/objects/deals`, not search, which stops at 10,000)
  returns at most 100 ids a page, on the app's 100-per-10-seconds budget. The connector declares
  240 requests a minute. 100,000 deals is 1,000 calls, about four minutes. A portal with a million
  deals would need about 42 minutes, past the sync job's 30-minute expiry.
- ADR 0022 first planned this as a weekly job for contacts. Contacts are now daily counts with no
  ids (ADR 0022 item 2), so only deals need it.

## Decision

### The stream declares it

A record stream with `restateBy` may declare `liveIds`:

```ts
liveIds?: {
  /** How often to list. At least 24. HubSpot deals: 168 (weekly). */
  everyHours: number;
  /** Every `restateBy` value the platform still has, each at least once, in any order. */
  list(ctx: ConnectorContext<Config, Credentials>): AsyncIterable<string>;
};
```

- The values are the stream's group ids, exactly as its read writes them in the `restateBy` column
  (a pseudonym if the read emits one, ADR 0034). The runner checks each one as it checks a row's
  group: a non-empty string of at most 1,000 bytes.
- The listing must be a **superset** of what the read could return: any record the read would
  land, live today, is listed. Ids the read leaves out (HubSpot deals with impossible creation
  dates) may be listed too; they are never held, so they change nothing. A listing filtered more
  narrowly than the read (one pipeline of several, say) would delete real records, so a connector
  that can't list everything doesn't declare `liveIds`.
- `defineStream` refuses `liveIds` on a stream without `restateBy`, or with `everyHours` under 24.
- It goes through `ctx.http`, `ctx.signal` and `ctx.reportUsage` like `read`, with the same rate
  limit and the same retry classification of errors. Listed ids are never logged.

`liveIds` is optional and new, so the connector contract stays at `sdkVersion: 1`. The SDK's
`Destination` gains methods for it (below). Only the core implements `Destination` (the warehouse,
the worker's wrapper and the SDK's test destination), so no connector changes.

### When it runs

- In the `sync.connection` job, after the stream's incremental read and its wh load, and only when
  that read was clean (no error, nothing held). A run that failed has nothing settled to compare.
- Due when the last listing that finished is at least `everyHours` old (with the same 30-minute
  slack as `everyHours` on reads). A listing that failed is tried again at most once every 24 hours,
  so a broken listing never costs a platform call every hour.
- Never on a requested range (a backfill a person asked for) or on a backfill chunk: only
  incremental runs. Deletion doesn't depend on how far a backfill has reached, since only groups
  Backcast holds are ever deleted.
- A connection that's disabled, removed, in a locked workspace (ADR 0039) or a read-only one isn't
  synced, so it isn't listed either. When a paused connection resumes, its listing is overdue and
  runs on the first clean sync, after that sync has landed the tombstones HubSpot still has. That is
  exactly the gap this closes.
- The listing's time counts in that run's `sync_runs` row (#323): no new job, queue or table for a
  host to read. A HubSpot run that lists is a few minutes longer once a week.
- Two new columns on `sync_state`: `live_ids_at` (when the last listing finished, compared or held)
  and `live_ids_tried_at` (when the last one started). `StreamState` gains `liveIdsAt` and
  `liveIdsTriedAt`, and `plan.ts` a pure `liveIdsDue(stream, state, now)`, unit tested like
  `incrementalDue`.

### Staging the ids

The runner never holds the whole set. It reads the iterable, buffers up to 5,000 ids and hands each
batch to the destination, which stages it in the database, one short transaction per batch.

- **`raw.live_id_listings`**: `id`, `workspace_id`, `connection_id`, `stream`, `started_at`
  (`now()` in the database when the listing begins), `held_reason` (null unless its pass was
  held), `released_by` (a user, set null when they go) and `released_at` (see "Releasing a hold").
  Foreign key to the connection, cascading.
- **`raw.live_ids`**: `workspace_id`, `listing_id`, `id text` (1 to 1,000 bytes), primary key
  (`listing_id`, `id`), cascading from its listing. Inserts are `on conflict do nothing`, since
  pagination can repeat an id. The table is `unlogged`: it's scratch, cheap to write, and a crash
  that empties it also killed the listing it belonged to.
- Both carry `workspace_id` with RLS on (`workspace_isolation` plus `system_all`, ADR 0001 and
  0018), like every other table. Only `packages/warehouse` writes them.
- A listing that fails, or whose pass deletes, deletes its staged rows. A **held** listing keeps
  them, so a person can release it, until it's released, replaced by the stream's next listing, or
  7 days old. The daily sweep (the one that already deletes old query logs and sync runs) deletes
  unfinished listings older than a day, which a dead worker left behind, and held ones older than
  7 days. A held listing's row stays as the record of its release until the next listing replaces
  it.

The new `Destination` methods, used only for streams with `liveIds`:

```ts
/** Starts a listing; returns its id. */
beginLiveIds(connectionId: string, stream: string): Promise<string>;
/** Stages a batch of listed ids. */
stageLiveIds(listingId: string, ids: readonly string[]): Promise<void>;
/**
 * Compares the finished listing with what's held and deletes the missing groups, or holds.
 * `holdLifted` only for a released listing (see "Releasing a hold").
 */
reconcileLiveIds(listingId: string, opts?: { holdLifted?: boolean }): Promise<LiveIdsOutcome>;
/** Drops a listing that didn't finish. Deletes nothing else. */
abandonLiveIds(listingId: string): Promise<void>;
```

`reconcileLiveIds` is called only after the iterable has ended without throwing and without the
signal aborting. Any error, from the platform, a bad id or the job's deadline, abandons the
listing: nothing is deleted. The whole listing is retried under `retryDecision` within the job's
time, each attempt a new listing from the start.

### The comparison

In one transaction for one connection and stream, inside the workspace (`withWorkspace`), taking
the raw advisory lock for the connection and stream, then the wh lock for the connection and the
stream's group table (the order loads take them in, so no deadlock):

1. **Held**: the distinct groups the stream holds: `group_key` in `raw.records` for the connection
   and stream (the existing partial index `records_group_idx` serves it), union the mapping's
   `group` column in its wh table for the connection, when the stream has a group mapping.
2. **Missing**: held groups with no row in `raw.live_ids` for this listing (an anti-join,
   `not exists`), **and** with no raw row landed at or after the listing's `started_at`. A group
   landed while the listing ran (a new deal the listing paged past, a backfill on another job) is
   never deleted by it.
3. **Guard** (next section). If it holds, nothing is deleted.
4. **Delete** the missing groups' rows from `raw.records` and from the wh table, on every date,
   ignoring retention floors: deleting can't bring back a month retention dropped. Batches of 1,000
   groups, as group loads do, in the same transaction.
5. Delete the listing's staged rows (a held listing keeps them), and return `{ listed, held, deleted }` or
   `{ held: reason, listed, heldGroups, missing }`.

No step reads or writes another workspace: every statement runs under RLS with the workspace set,
filters by `connection_id` and the listing's id, and the listing's own row names its connection,
which the destination checks matches the one it was given. A dimension the deleted groups named
(a pipeline stage in `wh.crm_pipelines`) stays: other groups may use it, and a name isn't a fact.

### The hold

Deleting is the whole point of this pass, so the guard is on what it would delete, not on rows
read. A pure SDK function, `checkLiveIds({ held, missing, listed })`, unit tested like
`checkRestatement`, decides. The pass is **held** when:

- the listing is **empty** and the stream holds any group; or
- it would delete **every** group the stream holds; or
- it would delete **more than 10 groups and more than 10% of the groups held** ("sharply
  smaller"). Both constants are exported from the SDK (`LIVE_IDS_MAX_DELETE_RATIO = 0.1`,
  `LIVE_IDS_ALWAYS_ALLOWED = 10`).

Why 10%, when ADR 0002 holds a window at 50%: tombstones already remove what's deleted while
syncing runs, so a weekly pass on a healthy connection finds only permanent deletes, a handful at
most. A pass that would remove a tenth of a stream's records is far more likely a listing that
ended early without an error, or a key that now sees less of the portal, than real deletions. The
floor of 10 lets a small portal lose a few deals to a GDPR request without anyone being asked.

A held pass:

- deletes nothing, records the reason on `sync_state` (`live_ids_held`, text, cleared by the next
  pass that isn't held) and sets `live_ids_at`, so it's tried again a week later, not every hour;
- leaves the stream's own status, `last_error` and `complete_through` alone: the records the read
  landed are fine;
- is logged as a warning with the counts, and shown on the connection's Health page beside the
  stream: "HubSpot no longer lists 1,240 of 9,800 deals Backcast holds. Nothing was removed."

The likely real case is a connection resumed after months, whose portal was cleaned up meanwhile.
Its pass stays held until the numbers come back under the limit, or a person releases it.

### Releasing a hold

An owner or admin can release a held pass from the connection's Health page: **Accept these
deletions**, beside the held message, with the counts it would delete.

- The server action refuses members, a session as a member (ADR 0030), a read-only workspace
  (ADR 0017) and a locked one (ADR 0039). It also refuses when the held listing started more than
  **7 days** ago: the page then says the next weekly listing will be used, and offers nothing to
  release until that listing is held in turn.
- It records `released_by` and `released_at` on the listing and queues the connection's sync. It
  deletes nothing itself: warehouse writes stay in the worker, serialized per connection.
- At the start of that sync, before any read, the worker checks again that the listing is held,
  released, not yet run and at most 7 days old, then calls
  `reconcileLiveIds(listingId, { holdLifted: true })` **once**. That runs the comparison above on
  the same staged ids, with the guard skipped. Everything else stands: only groups the stream
  still holds, and none whose raw row landed after the listing started, so a deal changed since
  (and so still live) is never deleted. Its staged rows are then deleted, and `live_ids_held` is
  cleared.
- If the listing is past 7 days by then, or already replaced, the worker does nothing with it and
  logs why. The next weekly listing is compared as usual, under the hold.
- A release is logged at info with the workspace, connection, listing, user and counts; never the
  ids.

Seven days because a release is a person's judgment about counts they saw. A week later the
platform has moved on, and the next listing is due anyway.

### HubSpot deals, the first user

- The `deals` stream declares `liveIds` with `everyHours: 168`. Its `list` pages
  `GET /crm/v3/objects/deals?limit=100` (live records only, no properties asked for) and yields each
  record's `id`. Contract tests run it against a stripped recording of two pages.
- Tombstones from the archived list stay. They remove a deal on the next hourly sync, not up to a
  week later, and they make the weekly pass's deletions small enough to sit under the hold.
- `contact_daily` holds counts, not ids, and doesn't declare it.
- `crm.objects.deals.read`, which the key already needs, covers the list endpoint.

Once it ships, the HubSpot docs page's "Deleted deals" limit says:

> **Deleted deals.** A deal deleted in HubSpot leaves Backcast on the next sync. Once a week
> Backcast also checks the deals HubSpot still has and removes any it no longer has, which catches
> deals deleted permanently or while syncing was off. A deal deleted that way can stay for up to a
> week. If the check would remove more than a tenth of the connection's deals, it removes none and
> the connection's Health page says so. An owner or admin can accept those deletions there within
> a week.

## Consequences

- A record stream can lose records the platform forgot to tell it about, without loading every id
  into memory or holding a transaction across platform calls. HubSpot's deal metrics stop counting
  deals that are gone.
- The connector contract grows one optional property. `Destination` grows four methods, which the
  warehouse, the worker's wrapper and the SDK's in-memory test destination implement.
- Changing the connector SDK and the warehouse schemas changes shared contracts, so a maintainer
  must accept this ADR before anything is built.
- Building it needs one migration, numbered by the maintainer: the two staging tables with RLS
  (the listing row carrying who released it and when), and three columns on `sync_state`, with up
  and down tests.
- A held pass can be released by an owner or admin, which keeps its staged ids for up to 7 days
  and adds one server action, one button on the Health page and one check at the start of a sync.
  A release deletes records on a person's say-so, so it is recorded and logged, and it is refused
  when the listing behind it is stale.
- Tests it needs: unit tests for `liveIdsDue` and `checkLiveIds`; runner tests that an error, a bad
  id or an abort mid-listing deletes nothing and a held pass deletes nothing; warehouse tests on a
  real database that a group landed after the listing began survives, that a wh-only deal (raw
  past its limit) is deleted when missing, and that raw and wh go together; **tenant isolation
  tests** that a listing staged in workspace A is invisible in B, that reconciling in A with B's
  connection id deletes nothing, and that B's raw and wh rows survive A's pass; HubSpot contract
  tests against a recording; a sweep test for abandoned and stale held listings; and **release
  tests**: an owner or admin's release runs the held reconcile once with the hold lifted and
  records who and when, a second sync doesn't run it again, members and a session as a member
  are refused, a listing older than 7 days is refused at the action and again in the worker, a
  group landed after the listing started survives a release, and a release in workspace A can't
  name B's listing.
- A weekly HubSpot run costs about one call per 100 deals more. A portal near a million deals won't
  finish inside one job, so its listing is abandoned every week and logged; the pass does nothing
  for it until listings can resume (open questions).
- A deal deleted permanently, or while syncing was off, can still count for up to a week, and
  longer if its pass is held and no one releases it.

## Amended at build

1. **Built as a stack.** The first step adds the SDK's declaration (`liveIds` on a stream, refused
   without `restateBy` or under 24 hours), `liveIdsDue`, `checkLiveIds` and its two constants,
   `StreamState`'s `liveIdsAt` and `liveIdsTriedAt` (saved by the worker), and migration 0102.
   Nothing lists yet: the `Destination` methods, the runner, HubSpot's listing, the release and the
   sweep follow in their own PRs.
2. **The daily retry is a constant.** `liveIdsDue` treats a listing that started after the last one
   finished as failed, and tries it again once `LIVE_IDS_RETRY_HOURS` (24) have passed, with the
   same slack as `everyHours`.
3. **Migration 0102.** `raw.live_ids` references its listing by (`workspace_id`, `listing_id`), so
   `raw.live_id_listings` also has a unique (`workspace_id`, `id`); an unlogged table may reference
   a logged one, so the staged ids cascade with their listing. `held_reason` and `live_ids_held`
   are 1 to 1,000 characters, and a check allows `released_at` only on a held listing. Removing a
   connection purges its listings (`PURGE_TABLES`), and their staged ids with them.
4. **The `Destination` methods.** The warehouse's `rawDestination` takes the connection's
   `provider` to find the stream's wh group table (`mappings.groupTableFor`), and refuses a live-id
   call without it rather than compare raw alone. `beginLiveIds` deletes the stream's earlier
   listings, which is what "replaced by the stream's next listing" means. A pass that deletes
   removes its listing row with its ids, so a listing row left behind is either held or
   unfinished; a released pass keeps its row and drops its ids. `reconcileLiveIds` refuses
   `holdLifted` on a listing that isn't held and released. `LiveIdsOutcome` names the held-group
   count `heldGroups` in both shapes, so `held` is `false` or the reason:
   `{ held: false, listed, heldGroups, deleted }` or `{ held: reason, listed, heldGroups, missing }`.
   The SDK's `MemoryDestination` implements the same, with `release(listingId)` for tests.
5. **The runner and HubSpot deals.** The SDK's `runLiveIds` runs a pass, separate from `runSync`,
   since the worker calls it after the stream's wh load. It sets `liveIdsTriedAt` when it starts,
   and `liveIdsAt` once the listing finishes, whether compared or held. The worker lists only on
   an incremental run of the connection's own (no requested range) whose read landed a window,
   cleanly and wholly in wh. A run that skipped the read because it wasn't due doesn't list. A
   listing that fails is logged as a warning and leaves the stream's status alone, like a held
   pass. Each run's outcome carries the pass (`StreamOutcome.liveIds`). HubSpot's two recorded
   list pages are built by hand in the shape of the recorded deal searches (fixtures README). The
   docs page's last sentence, on the Health page and accepting, lands with the release.
6. **Releasing and the sweep.** The Health page shows a held pass in its connection's row, in the
   check's own words with its counts, not a sentence built from counts the listing row doesn't
   keep. A pass waits on a person while its stream's
   `live_ids_held` is set and its listing is held; the worker's release run clears
   `live_ids_held`, which is how a second sync knows it already ran. The action
   (`acceptLiveIdDeletions`) has no `operateAs`, so every operate-as session is refused. The
   worker runs released passes before any read on an incremental run of the connection's own.
   The sweep deletes unfinished listings after `LIVE_ID_UNFINISHED_HOURS` (24) and the staged ids
   of held ones after `LIVE_ID_HOLD_DAYS` (7), keeping their rows.
7. **The hold's reason in plain words.** `checkLiveIds`'s reasons were engineers' words ("the
   platform no longer lists 24 of 120 groups held (20.0%)"). They're now a sentence for the person
   who accepts the hold, in "records" and "the platform" since the function knows only counts:
   "The weekly check found 24 of 120 records no longer on the platform (20%), over the 10% limit,
   so nothing was removed." Its inputs, its decisions and the SDK's types are unchanged. The Health
   page names the stream's records and the connector (`liveIdHoldMessage` in
   `lib/live-id-hold.ts`): "The weekly check of deals found 24 of 120 deals no longer on HubSpot
   (20%), over the 10% limit, so nothing was removed.", followed by "Accept these deletions if
   that's right." where the button is offered.

## Open questions

- **Very large streams.** Should a listing resume across jobs (a cursor the connector returns, the
  staged ids kept between runs) so a portal with millions of deals can finish? It adds state the
  SDK doesn't have today; nothing needs it yet.
- **Where the staging tables live.** `raw` keeps them inside the warehouse package's schemas, but
  they aren't connector output. A `public` table owned by the warehouse package is the alternative.
- **Other streams.** Shopify orders restate by `orderId` too. Shopify deletes orders rarely and
  its order webhooks aren't used for this, so it doesn't declare `liveIds` here. Should it, once a
  shop with deleted orders shows the need?
