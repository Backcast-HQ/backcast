<img src="docs/brand/mark.svg" width="56" height="56" alt="">

# Backcast

Open source marketing data for Shopify brands and the agencies that serve them. Backcast pulls data
from the store and every marketing channel, measures each client against targets, and helps build
reports.

Early development. Nothing here is ready to run in production yet.

## Develop

Needs Node 22 or later and pnpm 10 (`corepack enable` picks up the pinned version).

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
docker build --target quickstart -t backcast:quickstart .
docker run -d --name backcast -p 3000:3000 -v backcast:/data --restart unless-stopped backcast:quickstart
```

Then open http://localhost:3000. On first start it generates database passwords and a master key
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
