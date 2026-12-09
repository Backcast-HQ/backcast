# @backcast/ui

## 0.5.0

### Minor Changes

- e37e448: Invite your team. Each workspace has a Members page. Owners and admins invite someone by email as a member or admin and get a link to send them, shown once, working for 7 days, once, and only for that address. The invitation page lets them create an account, or sign in, and join. Owners change roles; owners remove anyone, admins remove members, and anyone can leave, but a workspace always keeps an owner. Sign-up is open to the first account and to addresses with an open invitation. Migration 0020 adds `invitations` (only a hash of each token is stored) and lets members of a workspace see each other's name and email there. `@backcast/db` adds `listMembers`, `setMemberRole`, `removeMember`, `createInvitation`, `listInvitations` and `revokeInvitation`, and the system database's `invitationByToken` and `acceptInvitation`. The UI kit gains a `members` icon.

## 0.4.0

### Minor Changes

- d07975f: Bring in the Confluence mark from backcasthq.com. `@backcast/ui` exports `Mark` and `Logo` (the mark beside the name) next to `Wordmark`. The app's sidebar, phone header and sign-in pages show the logo, the app and docs have a favicon and an Apple touch icon, and the docs nav shows the mark. Signed-out visitors get the icons too, so the sign-in tab isn't blank.

### Patch Changes

- 31fe64a: A client is now a brand everywhere (ADR 0012), so Backcast reads right for an in-house team as well as an agency. Migration 0017 renames the `clients` table to `brands` and every `client_id` column to `brand_id`, with their constraints. A target is **internal** or **shared** (with anyone the team reports to), and an engagement target that reads the whole brand says `brand`; the migration rewrites the stored values, and API keys default to shared targets only.

  Breaking: `POST /v1/query` takes `brand_id` in place of `client_id`, and pages move from `/w/<slug>/c/<id>` to `/w/<slug>/b/<id>` with no redirect. Connector comments now say brand; no connector behaviour changes.

## 0.3.0

### Minor Changes

- 344f7d9: Add the web UI foundation: Tailwind 4 with the Contour kit's tokens as CSS variables (light and dark), bundled Schibsted Grotesk, Inter and IBM Plex Mono, and the first shared components in `@backcast/ui` (`Button`, `Card`, `Badge`, `Icon`, `Wordmark`). The app gets its shell: a sidebar from 1024 px, and on phones a top bar with a menu that opens as a modal panel. A light and dark toggle remembers the choice and otherwise follows the system setting.
- e2c999f: Add the single-client Overview: KPI tiles for revenue, orders, average order value, sessions, spend, ROAS, cost per order and click-through rate over complete days, compared with the previous period or the same days last year, and a chart of the chosen metric with a table of the same numbers. It reads through the semantic layer in process, says which metrics have no source yet, and shows the currency, time zone and last complete day. `@backcast/ui` adds `LineChart` (ECharts, themed from CSS variables) and `formatValue`, `relativeChange` and `formatChange`.
- 11f5b5d: Add sign-in and sign-up pages (email and password, on Better Auth) and a session guard for the app. Signed-out visitors to any app page go to sign-in and come back to the page they asked for. The first account sets up the install; after that, sign-up explains that it's by invitation. The menu shows who is signed in and has a sign-out button. `createAuth` takes `plugins` (the web app passes Better Auth's `nextCookies` so server actions set the session cookie), and `@backcast/ui` gains `Input`, `Field` and `Alert`.

## 0.2.0

No changes in this release.

## 0.1.0

No changes in this release.
