# 0059. Published reports, outside email and written summaries for plugins

- Status: Accepted
- Extends: [0019](0019-reports-and-the-report-builder.md): a plugin can read a published report's
  values. [0020](0020-share-links.md): a plugin can make a share link, and a share page can be laid
  out for a renderer. [0039](0039-workspace-deletion.md) ("Amended at build: email from plugins"):
  a plugin's email can go to people outside the workspace. [0024](0024-ai-assistant.md): text that
  isn't an answer in the chat, with its own guardrail. [0061](0061-audit-log.md): what a plugin
  does to a share link is in the log.
- Date: 2026-12-27

## Context

A host that sends people a report on a schedule needs four things the core doesn't give a plugin:
which reports are published and what they say, a link and a page a PDF renderer can print, email to
people who aren't members, and a few sentences on what the numbers show (CR-24, CR-25 and
CR-26). ADR 0020 left the server-made PDF to a host, and the core keeps out of rendering:
it only has to make its page printable by a machine.

Each of these goes past a line the core has held until now. A share link has always had a member who
made it, and ends with their membership. Plugin email has never carried an address: it names members
and the core looks them up. The assistant's text has only ever been shown to the person who asked.
So each needs its own rule, not just a function.

## Decision

Everything here is a member of `CoreServices`, bound to the plugin it's given to. All of it is
optional in the type, so a plugin checks for it on an older core. With no plugin installed, nothing
in the app changes.

### Published reports

- `core.reports.published(workspaceId, brandId?)` lists the saved reports with a published version,
  on brands that aren't archived: the report, its brand, its name, its pages and the version.
- `core.reports.run({ workspaceId, reportId, tab?, range? })` runs the latest published version and
  returns plain data: every page's modules, each with its title, metrics, rows, comparison and days,
  or the words it shows in place of numbers. A draft never comes back.
- **It reads as someone outside the team.** The reader is always `shared` (ADR 0011): what a plugin
  gets is what a share link shows, so an internal target can't reach an email or a model through it.
- **It reads as the app role inside one workspace**, under RLS, as every plugin read does
  (`templateReportServices`), and not as `backcast_system`. The caller names the workspace and RLS
  keeps the read there, whatever id the report has.
- `range` is a pick for the report's own date control, so it obeys the report: a report whose dates
  are locked refuses another range, as its share page would ignore one. The answer carries the page
  parameters (`query`) that show the same days, for the link and the renderer.
- Changes from the comparison are worked out by the core, as ratios, so no reader of the data has to
  do arithmetic on it.

### Share links a plugin makes

- `core.shareLinks.create({ workspaceId, reportId, label, expiresAt? })` makes a link to a saved
  report's latest published version and returns its id and URL. Every rule of ADR 0020 holds: the
  report must be published and its brand active, the token is sealed and never logged, and the page
  is the same page.
- **The maker is the plugin.** `share_links` gains `plugin`, the plugin's name (migration 0120). A
  link has a member who made it or a plugin, never both; the check constraint says so.
  A plugin's link has no membership to end with, so it doesn't end when any member leaves. What ends
  it is an owner or admin, the plugin itself, its expiry, the report's or the brand's deletion, or
  the workspace's.
- **People stay in charge of it.** It's listed with the report's other links, saying which plugin
  made it, and owners and admins copy and revoke it as they do any other. A plugin can't undo that.
- `core.shareLinks.revoke(linkId)` revokes only a link this plugin made. Any other id answers false,
  and doesn't say why. `backcast_system` finds which workspace the link is in; the app role revokes
  it there.
- **Both are in the audit log** (ADR 0061), where the workspace keeps one: `share_link.created` and
  `share_link.revoked`, by the system, written in the transaction that makes or revokes the link.
- Making a link is a change. It's refused in a workspace the host has made read only and in one
  scheduled for deletion, and making or revoking one is refused inside an operate-as session (ADR 0030). Revoking stays open in a read-only workspace.

### A page a renderer can print

- `/r/<token>?print=1` is the share page laid out for paper: every page of the report in order, in
  light colors whatever the system or the browser says, at the width it prints, with the brand's
  logo in the page and without the controls.
- **`data-ready="true"` on `<body>` means it can be printed.** The page's numbers, errors and empty
  states are in the HTML the server sends. What comes later is drawing: the charts, the fonts and
  the logo. The mark is set once every chart has drawn or has said that it couldn't, the images have
  loaded or failed, and the fonts are in. A chart that hasn't drawn in 20 seconds gives up and says
  so, so the mark always comes; a page that never sets it didn't run its scripts.
- **It answers on the address the renderer uses.** A host's renderer opens the page inside its own
  network, as `http://web:3000`. The app already serves a host outside its domain as the shared
  host, with workspace subdomains on or off, so nothing is opened for this. The one thing in the
  way is `upgrade-insecure-requests`, which the page's policy carries when the app's public address
  is https, and which would send every script and style on that plain address to https. It's left out
  of the answer only for a share page with `print=1`, asked for on a host that isn't one of the
  install's own. The Host header is the requester's to choose, but all it changes is that
  requester's own answer, and every load on the page is from the page's own origin either way.
- Opening the page this way counts as a view, like any other.

### Email to people outside the workspace

`core.mail.send` also takes `to: { emails }`: 1 to 20 addresses, each getting a copy of its own.
The open core would otherwise lend its operator's sending address to whoever holds a plugin, so:

- **Limits.** Outside recipients are counted across every plugin and kind, since a kind is only a
  name: 100 an hour in a workspace, the install's hourly allowance for all workspaces together
  (`BACKCAST_PLUGIN_EMAILS_PER_HOUR`), and 10 a day to any one address from a workspace. Past any of
  them nothing is sent. The checks and the record share one transaction and one lock.
- **Unsubscribing.** Every copy carries a link of its own, in the footer and in the
  `List-Unsubscribe` and `List-Unsubscribe-Post` headers (RFC 8058). Opening the link never
  unsubscribes, since mail scanners open links: it shows a page with one button. The button, and a
  mail program's one-click POST, do it. An opt-out holds for the workspace, the plugin, the kind and
  the address, and no plugin can read or undo it. The page needs no sign-in, says which workspace
  the email is from and never shows the address.
- **The least about the address.** The core stores no outside address. It keeps a keyed hash, made
  by the workspace's own vault key: enough to know an address that opted out when it comes round
  again, no use to anyone with only the database, never the same in two workspaces, and gone with
  the workspace's keys. So a limit per address can't be held across workspaces; the install's limit
  is what bounds that.
- **The link's token** is a random public id and a secret, like a share link's, with only the
  secret's hash stored.
- **Who it's from.** The sending address is always the install's. `fromName` changes only the name
  beside it, is refused if it looks like an address or a link, and the footer always names the
  workspace. `replyTo` must be the confirmed address of someone who is a member at the time,
  and never a client's (ADR 0060).
- **`brandId`** puts the brand's name, logo and accent at the top. The logo travels in the message,
  so opening it tells nobody anything.
- **One PDF**, `attachment`, up to 10 MB, whose bytes must be a PDF's.
- Sending outside is refused in a read-only workspace, in one scheduled for deletion and inside an
  operate-as session.
- **A send isn't in the audit log.** That log says who changed what, and who can reach what: a send
  changes neither, and a link in the email has its own event. Every send already has a record,
  `plugin_emails`, that a plugin can read, and a monthly report to every client would bury the
  changes an owner opens the log to find. An event couldn't say who it went to either, since no
  address is kept.

### A written summary

- `core.ai.summarize({ workspaceId, brandId, data, instructions?, maxWords? })` writes a few
  paragraphs about `data`, which is what `reports.run` returned, with the workspace's own model and
  key. It answers `off` when the workspace hasn't set up AI.
- **It's always a draft, and the core never sends it.** The answer says so in its type
  (`draft: true`), and the host must show it to a person who approves it. This is the block on
  publishing that ADR 0024 asked for: a summary with numbers that don't trace is returned with them
  named, never repaired or hidden.
- **The numbers are checked against a fresh run.** `data` names its report, page and days, and the
  core runs them again, as the assistant's check re-runs its queries. So the check never rests on
  what the plugin passed in. A stated number that isn't in the fresh values comes back in
  `untraced`. When the values have changed since the plugin's run, `stale` is true.
- **Text in the data is data.** Names and text go to the model inside the `<backcast-data>` element,
  escaped, as the assistant's tool results do. The model gets no tools, so an instruction hidden in
  a campaign's name has nothing to call.
- **It counts like an answer.** One `ai_usage` row, with the plugin's name and no person (migration
  0124), under the workspace's monthly token limit, and 30 summaries in ten minutes per plugin.
- **It can't crowd out the rest of a process.** Each writes two summaries at a time with at most ten
  waiting, and answers `limited` past that. A call to the model is given up on after two minutes,
  what's sent and what may come back are capped, and no transaction is open while it runs: one ends
  before the model is asked, and the check opens its own after.
- Asking changes nothing in the workspace, so a read-only one allows it, as it does the assistant.

### Where they run

Everything here works in the web app and the worker alike: a schedule runs in the worker, and it's
what most of this is for. So the code that runs a report, puts it into words and summarizes it lives
in packages both import, and the worker reads the same model settings and egress rules
(`BACKCAST_AI_EGRESS_ALLOW`) as the web app.

## Consequences

- A host can send a report with its link, its PDF and a checked draft of its summary, with the core
  deciding what an outside reader may see at every step.
- `share_links` rows can have no member behind them; anything that shows a maker has to say so.
- An install that sends outside email has a new kind of reader, one who never agreed to anything in
  the app. The opt-out and the limits are the core's to keep, not each plugin's.
- The check on a summary runs the report twice.
- The print page is a contract: a renderer waits on `data-ready`, so a module that draws in the
  browser must say when it's done.

## Amended at build

1. **Subdomain mode needed no change.** The app has always served a host outside its domain as the
   shared host, so only the policy's upgrade stood in a renderer's way.
2. **A chart that can't load says so** on every page, not just the printed one: the same code tells
   `data-ready` it's finished.
3. **One row per address, not per email.** `outside_recipients` holds one row for each address and
   kind, whose link's secret is made from the vault's key, so every email of a kind carries the same
   link and the table doesn't grow with each send. Migration 0121 holds it and the `outside` columns
   of `plugin_emails`.
4. **Running a report lives in `@backcast/report-run`,** the package both processes import: running
   the pages, the rows, the words around the numbers and `reports.run` itself. The page and the data
   a plugin reads share the words, so they never say different things. Each process runs two reports
   for plugins at a time, so a schedule can't take the connections syncs and pages need.
5. **Numbers in a summary's `instructions` are checked too**, unlike what a person types to the
   assistant: whoever approves the summary may not be who wrote them.
