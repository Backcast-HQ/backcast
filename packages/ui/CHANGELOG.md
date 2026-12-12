# @backcast/ui

## 0.13.0

### Minor Changes

- 480d422: A report's bars by platform, campaign or a field can show up to four metrics in one unit, side by side or stacked, across or as upright columns, and a breakdown can draw as a pie with each slice's share written on it.
- 1479048: A report chart can be a combo: two to four metrics over time on one chart, some as bars and some as lines, like spend as bars with ROAS as a line. Metrics in one unit share an axis and a second unit gets the right axis, never more than two. Its colors come from the brand's chart palette, in light and dark.
- 6929e9d: A report table can sort by any column, shade its cells by value, show the change in its own column as a percent or a difference, rename its columns, and write each metric short or with set decimals.
- 8b187d5: Adds `Select` to `@backcast/ui`: a native select with the kit's chevron, clear of the right border, and the kit's focus, invalid and disabled states. Every select in the app uses it.

### Patch Changes

- 3781002: A host's `workspaceLinks` can give each link an `icon` from a fixed set (`HOST_LINK_ICONS`): account, billing, plan, help, support, docs, settings, chart, mail or external. The menu shows it before the link's label, in the style of its own items. A link without an icon, or with a name outside the set, shows as before.

## 0.12.0

### Minor Changes

- ac3a1d1: A chart's compared period is now a dashed line, so it reads as the comparison at a glance and not only by its paler colour. Charts in saved reports get a legend naming the days shown and the compared days, and the Overview chart's legend shows the dashed line too. `ChartLegend` in `@backcast/ui` draws the key.
- 15ca69a: In the report builder, a module can be dragged into place by its grip on a wide screen, with a line showing where it will land; Up and Down still reorder from the keyboard and on a phone. Adds a `grip` icon.

### Patch Changes

- 9c352eb: A count is always shown as a whole number: a count chart's axis steps by whole numbers (never 0.5 of an order), and its short form is whole below a thousand.

## 0.11.0

### Minor Changes

- 0605047: Say when data retention removed the data (ADR 0025). With `BACKCAST_WH_RETENTION_MONTHS` set, a query whose range starts before the first day kept carries an additive `data_retention` warning (`months`, `removed_before`) in the API, MCP and the AI. Dashboards, reports, the report builder's tables and charts say "Removed by the data retention setting (N months)" instead of "No data" for a period entirely past the limit, with a note when a range reaches back past it. A target whose period is entirely past the limit says the same, and one partly past isn't judged, saying which days were removed (`data_retention` in MCP's `target_pacing`, with `retention_months` and `removed_before`).

### Patch Changes

- 0e198e6: AI provider settings for the assistant (ADR 0024), under Workspace > AI. Owners and admins pick a provider (Anthropic, OpenAI, Google Gemini, or any OpenAI-compatible endpoint, with Ollama and LM Studio presets), a model, an optional base URL and monthly token limit, and the workspace's own API key, then test the connection. The key is sealed with the workspace's key, bound to its provider and base URL, never shown again or logged; changing the provider or base URL needs the key again. Base URLs may reach your own network unless `BACKCAST_AI_PRIVATE_URLS=off`, and never a cloud metadata address. Migration 0040 adds the settings, conversation and usage tables. See "Set up the AI assistant" in the docs.

## 0.10.0

### Minor Changes

- 5d22ed7: Show a saved report, behind `BACKCAST_REPORT_BUILDER=on` (ADR 0019). A brand gains a **Reports** tab
  listing its saved reports. A report shows its tabs of key numbers, charts, tables, targets and text,
  and its controls: interactive ones as pickers applied together and kept in the link, locked ones
  as plain statements a link can't change. Targets are shared only unless the view includes internal
  ones. `LineChart` takes a `kind`: `area` (as before), `line` or `bar`.

## 0.9.0

No changes in this release.

## 0.8.0

No changes in this release.

## 0.7.0

No changes in this release.

## 0.6.0

### Minor Changes

- 6338633: **Make a key** on the API keys page now opens a dialog. The new key shows once in that dialog, with **Copy key** and **Done**, and is marked **New** in the list. Notices are now spruce-tinted in both themes instead of blue, so they sit on the green palette in dark mode.
- 7db4851: Backcast now tells you when a connection goes down. When a login needs someone to sign in again, or a stream fails two syncs in a row, the brand's Overview and Connections pages show a banner naming it, and the workspace's owners and admins get one email; they get one more when it's syncing again. Each owner and admin can turn the emails off for themselves under **Notifications**. Without email set up, the worker logs each alert instead.
- 08ed111: Confirmations are now a toast at the foot of the screen instead of a message left inside the form: saving a brand's name or its lead events, adding, changing or sharing a target, editing an engagement or an effort, changing efforts in bulk, and adding, editing or removing an app. A form inside a disclosure closes once it's saved. **Invite someone** on the Members page opens a dialog, which shows the new invitation link once; the invitation is then marked **New** under **Waiting to join**.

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
