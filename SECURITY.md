# Security policy

Backcast holds marketing and store data and the credentials used to fetch it, so we take reports
seriously.

## Reporting a vulnerability

Please don't open a public issue. Report it privately through GitHub:
[Report a vulnerability](https://github.com/Backcast-HQ/backcast/security/advisories/new).

Include what you found, how to reproduce it, and the impact you think it has. We'll acknowledge
the report within three working days and keep you updated until it's resolved. We'll credit you
in the advisory unless you'd rather we didn't.

## Supported versions

Backcast is in early development and has no stable release yet. Fixes land on `main` and in the
next release.

## Scope

In scope: this repository's code, including the web app, worker, connectors, API and MCP server,
and the Docker images built from it.

Particularly interesting: anything that reads or writes another workspace's data, exposes
connector credentials or AI provider keys, or lets text inside synced data steer the AI
assistant.
