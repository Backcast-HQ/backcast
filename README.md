<img src="docs/brand/mark.svg" width="56" height="56" alt="">

# Backcast

Open source marketing reporting for brands and the teams behind them: in-house marketing teams and
the agencies that serve them. Backcast pulls data from the store, the site and every marketing
channel into your own Postgres, measures each brand against its targets, and builds the monthly
report.

**Public beta.** Expect changes before 1.0: the `/v1` API only gets additive changes from here,
but the app and its settings will keep moving.

## What it does

- **Every channel in one place.** Shopify, Google Ads, Meta Ads, Google Analytics 4, Search
  Console, Klaviyo, Google Sheets and CSV, synced into a warehouse in your Postgres, daily and
  restated as platforms revise their numbers.
- **Numbers you can defend.** Each metric is defined once and every view reads it the same way.
  Rates are ratios of sums, currencies are converted at each day's rate, days are counted in the
  brand's own time zone, and a day with no data is never shown as zero.
- **Stores and lead generation.** Each brand is an online store, a lead generation business or
  both, and its Overview starts from the metrics that fit. You choose which Google Analytics key
  events count as a lead.
- **Engagements and targets.** Group campaigns into efforts and engagements, set monthly,
  quarterly or whole-run targets, and see whether each is on track, met or missed. Targets are
  internal or shared, and shared reports never show internal ones.
- **Monthly reports.** A report for any finished month, against the month before and the year
  before, ready to print or save as a PDF.
- **An API.** Query any metric for any brand with a scoped key, from Looker Studio, a spreadsheet
  or your own code.

Documentation: [docs.backcasthq.com](https://docs.backcasthq.com).

## Develop

Needs Node 22.19 or later and pnpm 10 (`corepack enable` picks up the pinned version).

```sh
pnpm install
pnpm dev        # web app and worker
pnpm typecheck
pnpm lint
pnpm test
```

## Quick start

To try Backcast, run everything (Postgres, the web app and the worker) in one container:

```sh
docker run -d --pull always --name backcast -p 127.0.0.1:3000:3000 -v backcast:/data \
  --restart unless-stopped ghcr.io/backcast-hq/backcast:quickstart > /dev/null &&
  docker logs -f backcast 2>&1 | sed -E '/^backcast: (ready|not ready|stopped)/q'
```

Or build it from this checkout with `docker build --target quickstart -t backcast:quickstart .`
and run `backcast:quickstart` without `--pull always`.

It shows what it's doing until `backcast: ready`, then open http://localhost:3000. On first start it generates database passwords and a master key
into `/data/secrets.env`, in the same volume as the data. That suits trying Backcast out, not
production: use the Compose setup below for that.

## Self-host

One image runs every role (`web`, `worker`, `migrate`). Docker Compose runs Caddy for HTTPS, the
web app, the worker, Postgres 16 and nightly backups:

```sh
cp docker/.env.example docker/.env   # set your domain, three database passwords and a master key
docker compose -f docker/compose.yml up -d
```

Migrations run on every start, before the web app and worker. Backups land in the `backups`
volume; copy them off the host.

Saved connector credentials and AI keys are encrypted with a key per workspace, and those keys are
encrypted with `BACKCAST_MASTER_KEY`. Backups don't contain the master key, so keep a copy of it
somewhere else: a backup restored without it has no usable credentials, and every connection needs
reconnecting. To rotate it, see the comments in `docker/.env.example`.

Backcast sends nothing to us. To report server errors to your own Sentry or a compatible service such
as GlitchTip, set `SENTRY_DSN`; events are scrubbed of credentials and personal data before they
leave.

**Upgrading:** read the notes for each version you're moving past, back up, then run the new
release: [Upgrading](https://docs.backcasthq.com/get-started/upgrading).

**Uninstalling:** remove Backcast, its data and the access it was given:
[Uninstalling](https://docs.backcasthq.com/get-started/uninstalling).

## Layout

- `apps/web`: the Next.js app
- `apps/docs`: the documentation site for docs.backcasthq.com (`pnpm --filter @backcast/docs dev`, then
  open http://localhost:3001). Pages are MDX in `apps/docs/content/docs`; update them in the same
  PR as the code they describe.
- `apps/worker`: background jobs
- `packages/*`: shared packages (database, semantic layer, warehouse, UI and more)
- `packages/connectors/*`: one package per data source, built on `packages/connectors-sdk`

## License

AGPL-3.0-only, except the SDK packages, which are Apache-2.0 and carry their own LICENSE file.

Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md). Contributors sign a
[Contributor License Agreement](CLA/README.md) once, which lets Backcast Cloud fund the open source
core.
