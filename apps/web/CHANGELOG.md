# @backcast/web

## 0.3.0

### Minor Changes

- fa4a754: Generate the OpenAPI 3.1 document from the Zod schemas (`openApiDocument`, `pnpm openapi`), commit it as `docs/openapi.json`, and serve it at `GET /v1/openapi.json`. Request fields now carry descriptions.
- 61adaa6: Serve `POST /v1/query`, authenticated by an API key. A client-scoped key can only name its own client. Every error comes back as an `ApiError` (new in `@backcast/core`) with a stable code: 400, 401, 403, 404, 413, 415 or 500. `QueryError` now says when a client wasn't found. See `docs/api.md`.
- 344f7d9: Add the web UI foundation: Tailwind 4 with the Contour kit's tokens as CSS variables (light and dark), bundled Schibsted Grotesk, Inter and IBM Plex Mono, and the first shared components in `@backcast/ui` (`Button`, `Card`, `Badge`, `Icon`, `Wordmark`). The app gets its shell: a sidebar from 1024 px, and on phones a top bar with a menu that opens as a modal panel. A light and dark toggle remembers the choice and otherwise follows the system setting.
- b971654: Add the workspace and client lists. Home lists the workspaces you belong to and opens the only one directly; a workspace page lists its clients with their reporting currency and time zone. A workspace you don't belong to is a 404. With `BACKCAST_DEMO=on`, someone with no workspaces can open the demo workspace. `@backcast/db` adds `workspacesForUser`, `withMember` (runs inside a workspace only after checking membership in the same transaction), `listClients`, `getClient`, `workspaceExists` and `addMember`. `@backcast/demo` exports `DEMO_WORKSPACE` alone from `@backcast/demo/workspace`.
- e2c999f: Add the single-client Overview: KPI tiles for revenue, orders, average order value, sessions, spend, ROAS, cost per order and click-through rate over complete days, compared with the previous period or the same days last year, and a chart of the chosen metric with a table of the same numbers. It reads through the semantic layer in process, says which metrics have no source yet, and shows the currency, time zone and last complete day. `@backcast/ui` adds `LineChart` (ECharts, themed from CSS variables) and `formatValue`, `relativeChange` and `formatChange`.
- 11f5b5d: Add sign-in and sign-up pages (email and password, on Better Auth) and a session guard for the app. Signed-out visitors to any app page go to sign-in and come back to the page they asked for. The first account sets up the install; after that, sign-up explains that it's by invitation. The menu shows who is signed in and has a sign-out button. `createAuth` takes `plugins` (the web app passes Better Auth's `nextCookies` so server actions set the session cookie), and `@backcast/ui` gains `Input`, `Field` and `Alert`.

### Patch Changes

- Updated dependencies [d44e9bd]
- Updated dependencies [ec9611e]
- Updated dependencies [f87924a]
- Updated dependencies [61adaa6]
- Updated dependencies [da28ae6]
- Updated dependencies [d1b1129]
- Updated dependencies [4876984]
- Updated dependencies [fa4a754]
- Updated dependencies [e50eb96]
- Updated dependencies [61adaa6]
- Updated dependencies [f24f2d8]
- Updated dependencies [37f18af]
- Updated dependencies [fa78e63]
- Updated dependencies [e43460f]
- Updated dependencies [f6ce5f9]
- Updated dependencies [344f7d9]
- Updated dependencies [6910cac]
- Updated dependencies [b971654]
- Updated dependencies [e2c999f]
- Updated dependencies [11f5b5d]
  - @backcast/db@0.3.0
  - @backcast/core@0.3.0
  - @backcast/semantic@0.3.0
  - @backcast/ui@0.3.0
  - @backcast/demo@0.3.0
  - @backcast/auth@0.3.0

## 0.2.0

### Patch Changes

- @backcast/auth@0.2.0
  - @backcast/core@0.2.0

## 0.1.0

### Minor Changes

- c400222: Sign-in with email and password through Better Auth. The first person on an install can sign up; later people join by invitation. Self-hosters must set BACKCAST_AUTH_SECRET (see docker/.env.example).
- 966e7f8: Ship one Docker image that runs as web, worker or migrate, and a Docker Compose stack for self-hosting with Caddy, Postgres 16 and nightly backups.
- 95c8bdd: Optional server error reporting to your own Sentry or GlitchTip: set SENTRY_DSN. Events are scrubbed of credentials and personal data before they are sent. Off by default.
- 5e0ec6d: First versioned build: monorepo skeleton, CI and release tooling. Nothing runs yet beyond a placeholder page.

### Patch Changes

- Updated dependencies [c400222]
- Updated dependencies [0cdb166]
- Updated dependencies [95c8bdd]
- Updated dependencies [9dcf9b1]
  - @backcast/auth@0.1.0
  - @backcast/core@0.1.0
