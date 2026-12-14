---
"@backcast/connectors-sdk": minor
"@backcast/connector-csv": minor
"@backcast/ai": patch
"@backcast/worker": minor
"@backcast/web": minor
---

A connector's `ctx.http` reaches public addresses only (ADR 0040). The connector SDK's new
`@backcast/connectors-sdk/egress` export, `guardedHttp`, sends with undici's own fetch through a
pool that checks the address each connection actually goes to, on every redirect and for an address
written in the URL, and refuses private, loopback, link-local and cloud metadata addresses. The
worker and the web app's connect flow hand it to every connector, and the CSV connector now sends
through `ctx.http` instead of a guard of its own. `BACKCAST_EGRESS_ALLOW` lists addresses and CIDR
ranges on a self-hoster's own network that connectors may reach as well.

Upgrade: if you set `BACKCAST_CSV_ALLOW_PRIVATE=on` to read CSV files from your own network, list
those servers' addresses in `BACKCAST_EGRESS_ALLOW` instead, on the web app and the worker, such as
`BACKCAST_EGRESS_ALLOW=192.168.1.20`. `BACKCAST_CSV_ALLOW_PRIVATE=on` still works in this release,
with a warning at startup, and goes in the next minor release. A `BACKCAST_EGRESS_ALLOW` entry that
isn't an address or range stops the web app and the worker at startup, as does
`BACKCAST_E2E_FAKE_GOOGLE=on` with `NODE_ENV=production`: that flag is for browser checks only.

Security: CSV links can no longer reach a cloud metadata address that sits in public address space.
