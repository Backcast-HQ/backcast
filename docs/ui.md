# Web UI

The app in `apps/web` is Next.js with Tailwind 4 and shadcn/ui-style components in `packages/ui`,
styled to the Contour kit (the Backcast brand canvas).

## Tokens

`packages/ui/src/styles.css` holds the kit's tokens as CSS variables, light by default and dark
under the `dark` class on `<html>`, and maps them to Tailwind names: `bg-surface`, `bg-sunken`,
`border-border`, `text-muted`, `bg-action`, `text-target-text`, `bg-warning-bg` and so on. Use
those names, never raw hex, so dark mode follows.

- Fonts: Schibsted Grotesk for headings (`font-display`), Inter for UI and body, IBM Plex Mono for
  numbers and code (`tabular`, `label-mono`). They're bundled from npm (`@fontsource`); the app
  makes no requests to font services.
- Spruce (`action`, `nav-active`, `chart-line`) does the work. Alpenglow (`target`,
  `target-text`) is only for targets and progress: never buttons, links or errors.
- Status colors always come with a word or an icon. `Badge` needs its label for that reason.
- Notices (`Alert tone="info"`, `Badge tone="info"`) are spruce-tinted: a pale spruce surface in
  light, a deep one in dark, ink words and a spruce icon. The kit's blue Glacier banner clashed
  with the green UI, so Glacier is a chart color (`--viz-2`) only. Use a notice for something to
  know that isn't a problem; `warning` for a problem; `danger` for an error.
- Focused create and edit tasks open in a `Modal` (a native `<dialog>`: focus stays inside,
  Escape closes it, focus returns to the button). Show a result where it belongs, such as a new
  item in its list (`NewBadge` from `components/new-marks.tsx` marks it **New**), not as a message
  left in a form that stays open.
- Whatever a person does, they're told what became of it, in one of three places: see
  [Telling people what happened](#telling-people-what-happened).
- Keyboard focus is never left on `<body>` (WCAG 2.4.3). A browser takes focus from a button that
  becomes `disabled`, so a button waiting on its answer takes `pending`, never `disabled={pending}`:
  it looks turned off, keeps focus and refuses every press, Enter in its form's fields included. A
  refused form's button then moves focus to the first field marked `aria-invalid`, or the form's
  `role="alert"`, so mark the field, and give the alert its role; a form that finds its own problems
  before sending calls `focusProblemNext`. Something opened in place of its button uses
  `useSwapFocus`, and a question there is a `Confirm`, which takes focus itself so a key held on
  Delete can't answer it. A plain `<button>` that can turn off is `PendingButton`. Under all of
  them, `FocusKeeper` in the root layout moves focus to the next row, or the section's heading, when
  the focused control is taken off the page. `expectFocusKept` checks it: `e2e/focus.spec.ts`.
- Every select is `Select` from `@backcast/ui`: still a native `<select>` (phones keep their own
  picker, forms post it as ever), with the browser's arrow off and the kit's chevron drawn 12 px
  from the right edge, room left for it (`pr-9`), and `Input`'s focus ring, red border under
  `aria-invalid` and a sunken, muted look when disabled. `className` sizes the box,
  `selectClassName` styles the control. Don't write a bare `<select>` in `apps/web`.
  `e2e/select.spec.ts` checks the chevron's place: `docs/screenshots/select-*`.
- Every chart has its numbers in a table: `ChartTable` (`components/chart-table.tsx`), folded under it
  as **Show as a table**, or a list beside it that gives each value (a pie's). The table has all the
  chart shows on hover, the compared period included. A chart's `aria-label` says what it draws,
  once, with the days it covers, then `inTable()` where there's a table; never a trend read off it.
  `e2e/chart-tables.spec.ts`.
- Charts read `--chart-line`, `--chart-area`, `--chart-grid` and `--viz-1` to `--viz-6`.

### What each token must clear

WCAG asks 4.5:1 of text (1.4.3) and 3:1 of anything else someone has to see to use the page (1.4.11).
`packages/branding/test/contour.test.ts` holds Contour's tokens to it in both themes, and
`theme.test.ts` beside it holds every brand's theme to it, so change a color there and the test says
what it broke.

| Token                                                             | Against                                        | Least | Why                                                                                                |
| ----------------------------------------------------------------- | ---------------------------------------------- | ----- | -------------------------------------------------------------------------------------------------- |
| `--text`, `--text-2`, `--muted`                                   | `--surface`, `--canvas`, `--sunken`            | 4.5:1 | It's read.                                                                                         |
| `--action`, `--target-text`, `--success`, `--warning`, `--danger` | `--surface`, `--canvas`                        | 4.5:1 | Links and words in a color. A status color's own background too.                                   |
| `--border-strong`                                                 | `--surface`, `--canvas`                        | 3:1   | A field's border is all that says where it is. `--border` only separates, so it needn't.           |
| `--secondary-hover-border`                                        | the same, and its own fill `--secondary-hover` | 3:1   | And stronger than `--border-strong`, so an outline never fades under the pointer.                  |
| `--focus`                                                         | every surface, the menu included               | 3:1   | The focus ring. `--focus-halo`, the soft ring round a focused field, is extra: the border says it. |
| `--chart-line`, `--viz-1` to `--viz-6`, `--target`                | `--surface`                                    | 3:1   | Lines, bars and the target are drawn in cards. Never draw them straight on the canvas in light.    |

`--disabled` clears neither: WCAG leaves out controls that are turned off.

## Telling people what happened

One rule, for every screen:

1. **A toast** says what became of something a person did, whether it worked or not. A success goes
   by itself. An error stays until it's closed, with **Try again** where trying again is safe.
2. **In the form** goes a mistake the person has to fix: beside its field, marked `aria-invalid`,
   announced, with focus moved there. Never a toast alone, which could be gone before they've fixed
   it and doesn't say which field.
3. **A banner on the page** is for a condition that goes on: a connection is down, a workspace is
   read only. Never for something that just happened.

An error that isn't about a field (you may not, it's gone, the platform refused it, it couldn't be
saved) is a toast when there's no form, or the form has closed. When the form is still there with
what the person typed, the error stays in it, as its `role="alert"`, and isn't said again in a toast.

Some results stay on the page instead, because the person needs them there: something to keep (a new
API key, an invitation's link, a share link), and an answer that belongs beside what asked for it (a
connection test, a preview, which accounts connected and which didn't). Work that goes on after the
answer says it has started, not that it's done: "Sync queued."

**Words.** Short, plain, in the past tense, naming the thing: "API key “Looker” revoked." A name is
data: shown as text and cut to a readable length. An error says what to do next. Never an internal
error, an id, or that something exists which the person can't see.

**Banners** today: a newer release (`update-banner.tsx`), a read-only workspace
(`read-only-banner.tsx`), a session as a member (`operate-as-banner.tsx`), connections that are down
(`connections-down.tsx`), a workspace scheduled for deletion (`deletion-scheduled.tsx`) and a report
someone else saved while you had it open (the builder). A new one needs a condition that lasts
longer than the visit, or that stops the page working until something's done about it.

**Server actions** answer with one shape, `ActionResult` (`lib/action-result.ts`): `done`, the words
for the toast; `error`, with the `field` it's about if there is one; and `again` when nothing was
done for a reason that may pass. An action adds its own fields beside those: what was typed, or a
result that stays on the page. `quoted(name)` puts a name in a sentence.

A component runs one through a hook from `lib/use-action.ts`, never by itself. Both tell the person
what became of it from the action's own promise, once, so it's told after the form has closed, a
refresh has replaced it or the person has gone to another page.

- `useFormAction(action, { onDone, errors, repeatable, moved })` for a form. Spread its `form` on the
  `<form>` and show `state.error` in it. A success closes the `<details>` the form sits in, with focus
  on its summary. An error keeps what was typed, except a secret the server refused, and is a toast
  once the form isn't there to show it.
  A form that's only a button or a switch passes `errors: "toast"`. The form still posts without
  JavaScript, or before it has loaded: the page comes back with the answer, told as it loads, as long
  as the component is still on it. One that goes with what it removed is better called in its parent.
- `useAct()` for everything else: `act(() => archiveThing(id), { onDone, onError, repeatable })`.
  With `onError` the component shows the error itself while it's there.
- `repeatable` offers **Try again**, only where doing it twice comes to the same as once (turning
  something off, removing it), since an action that gave no answer may have been done. Never for
  adding, sending or copying. A refusal never offers it.
- A form that's only a button is `ButtonForm`, and a switch `SwitchForm`, both in
  `components/action-forms.tsx`.
- `moved` is what to say when the action goes on to another page, which can't say it itself.

`test/action-results.test.ts` lists every server action with how its result is told, and why for those
that don't use a toast: a new action, or a component that runs one by itself, fails there until someone
decides. `e2e/action-results.spec.ts` checks the hooks in a browser: `docs/screenshots/toast-error-*` and `result-error-in-form-*`.

Every copy button copies through `useCopy` (`lib/use-copy.ts`): "Copied to the clipboard." in a toast,
or that it couldn't, with the text on the page to select.

**The toast** is `useToast()` from `@backcast/ui`, under the `ToastProvider` in
`app/(app)/layout.tsx`: `toast("Saved.")` and `toast.error("Couldn't save it.", { retry })`. The
provider is only round the signed-in app. Sign-in, sign-up, invitations and unsubscribe answer on
the page itself or by going to another, share links have nothing to change, and a signed-out page
never says anything about an account in a toast.

- A success is ink, with a check, for six seconds, or longer when there's more to read. Moving
  the pointer onto any toast, or keyboard focus on it, holds them all (WCAG 2.2.1); one that comes up
  under a still pointer isn't held. An error is danger-toned, with an alert
  icon, and doesn't go by itself. Each has **Close**; closing one gives focus to the next, or back to
  where it was.
- Up to three show, the newest last. Past that the oldest successes go first; errors wait
  behind and say how many. The same words again replace the earlier toast.
- They're in an element at the end of `<body>` that moves into a modal `<dialog>` while one is open,
  since everything outside an open one can't be reached or read. It's a polite live region, so each
  toast is read out once.
- They sit at the foot of the screen: above the assistant's bar below 1024px, clear of its button
  and its open panel (`app/globals.css`), and at the top while they'd cover the focused control
  (`toastSide` in `toast-queue.ts`).
- `e2e/toasts.spec.ts` checks all of it: `docs/screenshots/toast-*`.

## Theme

People pick light or dark with the toggle at the foot of the menu; with no choice, the system
setting decides. The choice is kept in `localStorage`, and a small inline script in the root
layout applies it before the first paint.

Under the toggle, signed-in pages show the running version in muted mono, "Backcast v0.10.0" or
"Backcast dev", linking that release on GitHub or the releases list (`versionLink` in
`lib/version.ts`, from `BACKCAST_VERSION` as `/api/health` reads it). Share links don't.

## The walkthrough

A workspace's pages carry the first-login walkthrough (issue #185, `components/walkthrough.tsx`): a
modal `<dialog>` of a few short steps on how Backcast works. It opens by itself on someone's first
visit to any workspace, the demo included, once: closing it (Skip, Close, Escape, the backdrop or
Done on the last step) calls `walkthroughDone`, which sets `users.walkthrough_seen_at` (migration 0055) on their own row. **How Backcast works** in the account menu opens it again. It isn't on the
workspace list or share links. In a session as a member (ADR 0030) it never opens by itself, and
`walkthroughDone` writes nothing.

The steps are one typed list, `WALKTHROUGH_STEPS` in `lib/walkthrough.ts`. A feature that ships adds
its step there, with `roles` or a `feature` (added to `WalkthroughFeature`, and turned on in
`walkthroughFeatures`) when not everyone has it. Keep each to two sentences. Next keeps focus as the
steps change, which a polite live region reads out; arrow keys move too.
`e2e/walkthrough.spec.ts` signs someone new up from an invitation to the demo:
`docs/screenshots/walkthrough-*`.

## A brand's theme

A brand can have an accent color (ADR 0029, `brands.accent_color`, migration 0057), chosen in its
Settings' **Theme** card (`components/brand-theme-form.tsx`): eight presets or a custom hex. Spruce
stores null. `@backcast/branding` derives the tokens from it for light and dark, re-hued from
Contour's and checked to AA, plus a chart palette picked to stay apart with color blindness.
`BrandTheme` (`components/brand-theme.tsx`) writes them as a plain `<style>` scoped to
`:root:not(.dark)` and `:root.dark`, from the brand's layout (`w/[slug]/b/[brandId]/layout.tsx`)
and from `SharedFrame`, so the brand's pages, menu included, and its share links wear it, and the
workspace's own pages don't. Keep it a plain `<style>` with no `href` or `precedence`: React would
hoist that and keep it after the brand's pages unmount. A theme never touches the target, status
or `--brand` (Backcast's wordmark) tokens. Screens: `docs/screenshots/brand-theme-*`.

A brand's logo is in `brand_logos` (migration 0057), set in the Settings' **Logo** card
(`components/brand-logo-form.tsx`, `saveBrandLogo` and `removeLogo`). `lib/logo-file.ts` checks the
upload by its bytes: PNG, JPEG or WebP, not animated, at most 512 KB, 32 to 4096 pixels a side;
SVG is refused. `BrandSummary.logo` is the logo's SHA-256, and `logoUrl` makes the team's URL from
it, `<brand>/logo/<sha256>`, served immutable; a share link's page loads `/r/<token>/logo`, which
checks the token and is never stored. Both send `nosniff`, a sandboxing CSP and
`Cross-Origin-Resource-Policy: same-origin` (`lib/logo-response.ts`). `BrandTile` shows the logo, or
the initials without one, in the brand switcher and the Brands list; `SharedFrame` shows it in its
header. Screens: `docs/screenshots/brand-logo-*`.

## Layout

Design at 375 px wide first. Below 1024 px the shell is a top bar with a menu button that opens a
modal panel; from 1024 px the same menu is a sidebar.

The menu has three parts, the same in the sidebar and the phone panel:

1. **The workspace.** Its tile (`components/workspace-switcher.tsx`) and its pages: Brands, Health
   and Settings, then any host links (`lib/workspace-nav.ts`). Brands isn't lit on a brand's
   pages, where the brand's own section is. Settings is lit on every settings page (see
   [Settings](#settings)).
2. **Brand**: the switcher (`components/brand-switcher.tsx`). A button shows the brand open, or
   **Choose a brand** on the workspace's own pages; it opens a search box (an ARIA combobox) over a
   listbox of the workspace's brands, with no link to the whole list: the workspace's Brands link
   above is that list, so the panel doesn't repeat it. Type to narrow (any part of the name, any
   case or accent), arrow keys to move, Enter to open, Escape to close (it closes the list, not the
   phone menu). The brands are `listBrands` under RLS, read in the workspace's layout,
   so it lists only brands the person can open. Choosing one keeps the page: from a brand's Efforts
   to the other's Efforts, from one engagement or saved report to the other brand's list, and
   otherwise to its Overview (`switchBrandHref` in `lib/brand-nav.ts`).
3. **The brand open**, headed with its name, on its pages only: Overview, Reports,
   Assistant; Efforts, Engagements; Conversions, Fields, Connections,
   Settings. Nine links in one run are hard to scan, so they're three, split by a rule: the
   brand's results, the work being measured, and how it's set up. No second tier of headings: the
   brand's name is the section's.

The brand open is the one in the URL; nothing else remembers it, so any link to a brand's page
shows that brand. A brand page's heading carries the brand's name over the page's, so the page
says where you are without the menu open, and the tab does too: "Overview · <brand> · Backcast",
or the workspace's name on its own pages, from the layouts' `namedTitle` (`lib/page-title.ts`), so a
page's `metadata.title` is only its own name (Brands and Overview, in the layouts' own folders, use
`ownTitle`). There are no breadcrumbs. Screens:
`docs/screenshots/brand-menu-*` and `brand-switcher-*`.

A page header's buttons (`PageHeader`'s `actions`) are the kit's small `Button` (`size="sm"`, 32
px): secondary, with primary only for the page's one main action, such as **New report**. That
holds for **Share** and **Print or save as PDF** on a report, too; `PrintButton` is `md` only
beside a row of 40 px controls. `e2e/reports.spec.ts` checks a saved report's:
`docs/screenshots/saved-report-header-*`.

The workspace's tile is a card whose headline is the workspace's name, in Schibsted at 15 px,
using the card's full width under a small row of its initials and an up-down chevron. The name is
the only word on it. A long name wraps to two lines, then ends in an ellipsis, with the whole name
in the name's title (not the link's, so a screen reader doesn't hear it twice). Nothing in it
overflows: the sidebar is 232 px at every width from 1024 px, and the phone menu up to 320 px.
The card never shrinks: with a brand open the menu is taller than a laptop screen, and the sidebar
scrolls rather than squeezing the name out of the card.
The whole card links to the workspace list, to switch or create a workspace, and its accessible
name ends "(switch workspace)", or "(workspace list)" with only one.
`e2e/workspace-card.create.spec.ts` checks it with "Northwind Outdoor Supply Company", a longer
name and one long word: `docs/screenshots/workspace-card-*`; `e2e/shell.spec.ts` checks it on a
brand's Overview: `docs/screenshots/workspace-card-brand-*`.

The sidebar is a column as tall as the page (the shell is at least the viewport's height), so its
`bg-sidebar` background and border run to the bottom of any page, however long. The menu inside it
sticks to the top of the viewport and scrolls on its own when it's taller than the screen. The
phone panel is at least the dialog's height and grows with its menu, so a menu taller than the
screen scrolls on the same background. `e2e/shell.spec.ts` checks both on the demo's Efforts page,
many screens long: `docs/screenshots/shell-long-*` and `shell-menu-long-*`.

A hosted deployment can add links to the end of a workspace's menu (the `workspaceLinks` host
service, `lib/workspace-nav.ts`). They're plain links, never the current page, and only paths or
http(s) URLs get through (`lib/host-links.ts`). A host's refusal on a form (`brandAllowance`) shows
in the form's danger `Alert`, with the host's link after the reason.

Owners and admins see a newer Backcast release above every page of a workspace
(`components/update-banner.tsx`, from `lib/update-notice.ts`): the worker's daily check keeps what
GitHub said in `release_check`, read with the system role, and it's compared with
`BACKCAST_VERSION`. An ordinary release is an `info` `Alert`, "Backcast 0.13.0 is available. You're
on 0.12.0.", with the release notes and upgrade guide, and **Dismiss** hides it until the next
version. When any release newer than the running one fixes security issues it's a `warning`
`Alert` whose only button is **Remind me tomorrow**. Both choices are cookies, read on the server so
a hidden notice never flashes. Members never see it; with `BACKCAST_UPDATE_CHECK=off`, a dev build,
or no check yet, nobody does. The browser checks pin the running version with
`BACKCAST_E2E_VERSION` (outside production only): `docs/screenshots/update-notice-*`.

A workspace a host has made read only (`workspaceAccess`) shows the host's message as a `warning`
`Alert` above every page (`components/read-only-banner.tsx`), with its link after the message.
Every server action that changes a workspace is wrapped in `workspaceAction`
(`lib/workspace-action.ts`). There it answers with that message instead of running; a new action
that isn't wrapped fails `test/workspace-actions.test.ts`.

## Not found and errors

`app/not-found.tsx` answers any address that isn't a page, and a workspace the person isn't in.
`w/[slug]/not-found.tsx` does the same beside the workspace's menu, for a brand, report or anything
else that isn't there (`[...rest]/page.tsx` sends unknown addresses to it). Each is one page with one
sentence whatever the reason, so it never says whether something exists: call `notFound()`, never a
page that explains. `error.tsx`, at the root, in a workspace and for share and unsubscribe links, offers **Try
again** and a way out, and never shows the error, which stays in the server's log;
`global-error.tsx` stands in when the root layout fails. They're `MessagePage` and `Message`
(`components/message-page.tsx`). Screens: `docs/screenshots/not-found-*` and `error-workspace-*`.

## Signing in

Email and password, on Better Auth (ADR 0007). The first person to sign up sets up the install;
after that, sign-up is by invitation and the page says so. Sign-ups run one at a time, under a
Postgres advisory lock shared by every web process, so two people signing up at the same moment
can't both become the first. The lock is held on `DATABASE_SYSTEM_URL`, so that must reach
Postgres directly or through a session-mode pooler, never a transaction-mode one. The forms are server actions, so they
work without JavaScript.

Every page under `app/(app)` is signed-in only. `proxy.ts` sends anyone without a session cookie
to `/sign-in?next=<the page>`, and they return there after signing in (only paths on this site are
followed). That check is optimistic: pages and server actions call `requireUser()` from
`lib/session.ts`, which reads the session itself.

Failed sign-ins are limited to 10 per account in 15 minutes, counted per visitor address when
there is one, so a stranger's guesses can't lock the owner out. Each address gets 50 sign-in and
sign-up attempts in 15 minutes. The address comes from `X-Forwarded-For` only when
`BACKCAST_TRUSTED_PROXY_HOPS` says how many proxies to trust (1 in the Compose stack, for Caddy);
otherwise the header is ignored, since anyone reaching the app directly could write it.

The forms are the only way to sign in or sign up with a password. Better Auth's own HTTP routes for
that, `POST /api/auth/sign-in/email` and `/api/auth/sign-up/email`, answer 404: with IP tracking
off, its rate limiter can't tell callers apart, so they would take unlimited guesses. So do
`/api/auth/verify-password` and `/api/auth/change-password`, which would let anyone holding a
session cookie guess its owner's password. The rest of `/api/auth`, such as the session and
sign-out, is unchanged, except that with email verification on `/api/auth/send-verification-email`
also answers 404: it would mail a link to any unconfirmed address for anyone who asked.

With `BACKCAST_EMAIL_VERIFICATION=on` (off by default; `lib/email-verification.ts`, checked at
startup in `instrumentation.ts`, which refuses to start without email), password sign-up confirms
the address first. The sign-up form then shows **Check your email** in place of the form
(`role="status"`, focus moves to its heading) rather than signing in; it says the same for an
address that already has an account, confirmed or not, which gets no email. The link is mailed
without waiting on SMTP, so a sign-up that mails and one that doesn't take as long. Signing in with the
right password before confirming says to confirm first and sends a new link (at most 5 per address and
200 per install an hour, `BACKCAST_VERIFICATION_EMAILS_PER_HOUR`). With verification on, a sign-up the
sign-up rule refuses is a 422 with code `SIGN_UP_NOT_ALLOWED`, since Better Auth hides a 403 behind its
"already has an account" answer. The e2e spec for it (`e2e/verification.spec.ts`) runs only with
`E2E_EMAIL_VERIFICATION=on`, against an app of its own.

### Proving an address

These pages under `app/(auth)` follow ADR 0065. Opening one changes nothing: only its server actions do.

- `/forgot-password` asks for an address and answers before looking it up (`lib/later.ts`), the same for
  every address: **Check your email**, `data-testid="check-email"`. Without email it says to ask whoever
  runs the install. From `/auth/sso/refused` it takes `next`, kept in a cookie (`lib/after-reset.ts`) so
  they go back to their organization's sign-in after signing in.
- `/reset-password#<token>`, from that email or `backcast reset-password`, sets the password and signs
  nobody in.
- `/confirm-address#<token>`, from the confirmation email, asks for the account's password, with **I
  didn't make this account, or don't remember the password** below it.
- `/sign-in/account` is where a Google or Microsoft sign-in waits for someone who may have an account:
  **You already have an account**, or, when the provider didn't vouch for the address, one page that's
  the same with an account or without. `/sign-in/account/link#<token>` is the emailed link, opened in the
  same browser.

**An emailed token is in the address's fragment.** `useLink` reads it, takes it out of the address bar
with `history.replaceState`, and sends it only in an action's body. Those pages are `no-store` and
`no-referrer` (`proxy.ts`). The other two are `same-origin`: a form sent without JavaScript from a
`no-referrer` page has `Origin: null`, which Next refuses, and their addresses hold no secret.

**Before a takeover**, `take-over.tsx` lists each API key and share link as text, with its workspace and
date, every box off. Limits on these emails are in `lib/mail-limits.ts`, and how many links one address
is sent is counted with the links (`packages/db/src/password-resets.ts`).

These pages use `usePageForm` and `MessagePanel`: signed-out pages have no toasts. Once signed in, what
changed is said once in a toast (`components/sign-in-news.tsx`).

`LastUsed` marks the button this browser used last. It keeps `google`, `microsoft` or `password` in
`localStorage`, under `backcast-last-sign-in`, and nothing else.

### Your account

`/account`, on the shared host, from **Your account** in the account menu. **Ways to sign in** lists the
password, Google and Microsoft, each **On** or **Off**, with buttons to add, change and remove
(`components/ways-to-sign-in.tsx`). `packages/auth/src/ways.ts` checks each change again: a sign-in from
the last 15 minutes, the current password to change or remove it, never the last way that works. A change
ends every sign-in and starts a new one, so the page drawn after it has to be read with the new cookie:
`signInHeaders()` in `lib/session.ts`. A sign-in held to one workspace, or staff looking on as someone, is
told whose it is to change. `e2e/account.spec.ts`; `docs/screenshots/account-*`.

## Workspaces and brands

`/` lists the workspaces the signed-in person belongs to, and opens the only one directly.
`/w/<slug>` lists that workspace's brands. Pages read tenant data with `requireWorkspace(slug)` and
`inWorkspace(ctx, fn)` from `lib/workspace.ts`: the first finds the workspace among the person's
memberships, the second runs `fn` through `withMember` from `@backcast/db`, which checks membership
again inside the same transaction before anything is read. A workspace someone doesn't belong to
is a 404, the same as one that doesn't exist.

`withMember` also holds the transaction to the person's brands (ADR 0060): row level security shows
no others, so `getBrand` finds nothing and the page is a 404. Never read for a signed-in person with
`withWorkspace`, which sees every brand; `test/member-reads.test.ts` lists the few places that may
use it. A **client** is refused by `inWorkspace` and `workspaceAction` unless the page passes
`{ clients: "read" }`, which runs `fn` in a read-only transaction, and is added to the list in
`test/client-role.test.ts`. Such a page reads targets and notes with `pageReader` (`lib/clients.ts`)
and shows no control that changes anything. The forms (`components/brand-access-fields.tsx`) show
only where a host's `memberScopes` says so; the browser checks turn it on in workspaces whose
address starts `e2e-scopes-` (`e2e/member-scopes.create.spec.ts`): `docs/screenshots/members-access-*`,
`members-invite-client-*`, `client-overview-*` and `client-access-*`.

With `BACKCAST_DEMO=on` and the demo loaded, anyone signed in who isn't in it yet sees "Open the
demo workspace" on the workspace list: in the empty state with no workspaces, and beside "Create a
workspace" otherwise (the workspace card leads there). It adds them to it as a member and opens it;
someone already in it keeps their role (`offersDemo` in `lib/demo.ts`, the `openDemo` action). Its
data is invented, so anyone signed in may look. People aren't: a member of the demo (not its
owners or admins) sees only their own row on Members, and "Demo member" where the reports list,
a report's History or a conflict message would name who saved (`lib/demo-privacy.ts`). The API
and MCP tools return no one's name or email. Screens: `docs/screenshots/workspaces-demo-offer-*`.

**Creating a workspace.** Anyone signed in can create one at `/workspaces/new`, linked from the
workspace list and its empty state. It takes a name and an address (the slug in `/w/<slug>`:
lowercase letters, numbers and inner hyphens, up to 63), made from the name when left blank.
Addresses are unique across the install, and a taken one says so. The creator becomes the owner:
`createWorkspace` in `@backcast/db` inserts the workspace and the owner's membership in one
transaction.

**Adding a brand.** Owners and admins add brands at `/w/<slug>/brands/new`, linked from the
brand list; members, as in the demo, see no link, and the page tells them it isn't theirs to do.
A brand has a name, a reporting time zone and a reporting currency.

- **Time zone.** Chosen from the IANA list, starting at the browser's own zone. It is the
  workspace's setting for that brand: every report counts days in it, and connectors never set
  or change it. ICU's old aliases (`Asia/Calcutta`) are offered by their current names
  (`Asia/Kolkata`), which the database's check accepts.
- **Currency.** An ISO 4217 code. Amounts in other currencies are converted to it at each day's
  rate.

`createBrand` in `@backcast/db` runs inside `inWorkspace`, so the role check and the insert share a
transaction, and RLS refuses a brand for any workspace but the one the transaction is in. Screens:
`docs/screenshots/workspace-new-*`, `brands-empty-*` and `brand-new-*`.

## Brand report

The monthly report page is gone (#185): `/w/<slug>/b/<brand id>/report` redirects to the brand's
saved reports, where it's the Monthly report starter. Its body (`components/report-body.tsx`,
`lib/report-data.ts`) still renders brand report share links made before, at `/r/<token>`.

## Sharing

Share links (ADR 0020) are made from a saved report's page: **Share** in its header
(`components/share-link-dialog.tsx`) says what the link shows (the report as last published, every
page), or, for a report with no published version, asks to publish it first and offers no form. A
label and an optional last day (min today) follow. After **Make link** the dialog locks (only
**Done** closes it) and shows the address with **Copy link**, and **Share links** in its text closes
it and moves focus to the list's heading. Creating is a write, so a read-only workspace refuses it;
copying and revoking aren't, so they still work there.

The report's page lists its own links under **Share links**, from `loadShareLinks` in
`lib/share-links.ts`: owners and admins see every link, a member their own. One card per link
(`components/share-link-card.tsx`), live ones first: the label, a state badge (Live, Expired,
Revoked), what it shows, who made it and when, its last day in the brand's time zone, and how often
it's been opened. A live link has **Copy link** (`components/share-link-copy.tsx`), which fetches
the address from its sealed copy only when pressed, never with the page, and shows it to select by
hand if the clipboard refuses; and **Revoke…**, a disclosure with the confirming button. Shared,
the report renders through `components/reports/saved-report-body.tsx`, the same body as the team's
page, without the internal targets switch or CSV downloads.

Brand links (the monthly report and the Overview) can't be made any more: the Overview has no
Share, the form takes only saved reports, and the brand's Sharing tab is gone
(`/w/<slug>/b/<brand id>/sharing` redirects to Reports). Those made before are listed, live ones first, under
**Older brand links** on the Reports page, the same cards, until revoked.

## Shared page

`/r/<token>`, outside the app's layout: a share link's view for anyone with
the link (ADR 0020). `openShareLink` in `lib/shared-view.ts` checks the token as the system role,
then reads the view in the link's workspace as the `shared` reader and counts the visit; the title
and the page share one read (React `cache`). `components/shared-frame.tsx` is the frame: the
brand's name and a **Read-only** badge over the page, **Powered by Backcast** under it, no workspace
navigation. The bodies are the team's own (`components/report-body.tsx`,
`components/overview-body.tsx`): the report with its month picker (no internal-targets choice), or
the Overview with its dates and comparison and plain tiles, since the metric is locked. Only the
view's interactive controls are read from the URL. Every link that doesn't open gets the one
`not-found.tsx` (404), whichever reason. `proxy.ts` passes `/r/` on signed out (with workspace
subdomains, only on the shared host), sets `cache-control: private, no-store`, `referrer-policy:
no-referrer` and `x-robots-tag: noindex, nofollow`, and limits each address (from
`BACKCAST_TRUSTED_PROXY_HOPS`) to 60 pages a minute; when the address isn't known, each link to 60
and every request together to 6,000. Past it, a 429 with `retry-after`. With no page margin in print
(`@page`), browsers print no header or footer, which would carry the token. The page sets robots and referrer metadata
too. It prints in light (`PrintInLight`).

## Saved reports

ADR 0019. `/w/<slug>/b/<brand id>/reports` lists the brand's saved reports (`listReports`); `/reports/<id>?tab=<tab id>&c=<json>&internal=1` shows one. The page reads the stored definition with `readDefinition`, keeps only the URL picks `readControlValues` allows (interactive controls, each in its shape), and runs the open tab with `runReportTab` in `lib/report-run.ts`: each module compiled to query API requests, each distinct request once through `runQuery` in the caller's transaction. A refused request fails only its modules, shown as a warning in the card; a module that no longer parses is a card naming the problem.

- **Controls** (`components/reports/report-controls-bar.tsx`). Interactive controls are one form applied with **Apply**, so a pick is one navigation and one `c`; locked ones are a plain list ("Campaign: All"). A filter is a disclosure of checkboxes with 40px rows, listing the values `filterChoices` reads under the report's locked filters, plus any picked value the data no longer has so it can be cleared. A custom range shows two date inputs.
- **Range line**. Under the controls bar: the report's days, then "compared with" and the compared days (`comparedDays` in `lib/report-view.ts`: the `compare_range` the open tab's modules that follow the report's dates and comparison were answered with, so a cut for incomplete days shows; left out when those modules differ or none compared), then the currency and time zone in `text-muted`. Nothing about comparison with **No comparison**.
- **Grid**. One column below 640 px; from there twelve columns, modules `full` (12), `two_thirds` (8), `half` (6), `third` (4), `quarter` (3) or `sixth` (2) of the row, except that below 1024 px a `quarter` spans 6 and a `sixth` 4, so nothing is narrower than a third on a tablet, in tab order. A module's `height` (1 to 4) spans that many grid rows from 640 px (`sm:row-span-N`), so shorter modules flow beside it; a tall chart over time's `LineChart` grows to fill them (at least its one-row 224 px, size-contained so its drawn height never holds rows open); breakdown bars, key numbers, tables and targets keep their size, with space below. The builder's module line adds "N rows tall" past one.
- **Modules** (`components/reports/report-modules.tsx`). Key numbers reuse `KpiTile`, with a server-drawn trend line (`sparkPaths`, gaps break the line) and the target in force inside each tile, under its change. A `scorecard` (one metric, compiled as key numbers) is a single `KpiTile` with no `Card` around it, in a `section` named by its title (default the metric's name, which is also the tile's label); its subtitle, trend line, target and days ("Nov 1 – 30, 2026 · vs Oct 1 – 31, 2026", pushed to the bottom) sit inside the tile, which fills a tall row. It has no CSV link. With a note or an error it falls back to a card that says so. Charts over time are one `LineChart` per metric (`kind` line, area or bar), never two units on one axis, the compared period a dashed `--muted` line (paler bars for `bar`) keyed by `ChartLegend` (the module's days, then the compared days; the Overview chart uses the same legend); a breakdown is a list of bars with values in mono and the change in words, largest first, "N more not shown" past the limit (a rate can't be summed into "Other"). A breakdown drawn as a `donut` is a server-drawn SVG ring (`Donut`, slices from `donutSlices` in `lib/report-view.ts`): one hue, `--chart-line` at falling opacity, largest first, "Other" in `--muted`, a hairline gap between slices, `print-color-adjust: exact`; the legend beside it (below on a phone) gives each value in mono, its change in words under its name as bars do, and its share, and the ring's `aria-label` reads the shares. Up to `MAX_DONUT_SLICES` (6) slices; past the limit the smallest are one "Other", so the shares come to the whole. Only a metric `canShare` allows (a sum that adds across values) draws as a donut; a rate or a non-additive measure falls back to bars. Its CSV holds every value, exact, not the drawn "Other" sum; switching Draw as to Donut drops a limit outside 2 to 6, and changing the breakdown keeps the donut. Values at zero or below, or with no data, get no slice and are counted under the legend. The editor's **Draw as** select appears with a breakdown. A `map` (Draw as: Map, offered only by `geo.country` or `geo.region`; one metric, no limit) is `PlaceMap` over `MapChart` in `@backcast/ui` on ECharts: places from `mapPlaces` in `lib/report-view.ts`, each place's color computed on a scale from zero (a 35% tint of `--viz-1` over `--surface`) to the most drawn (`--viz-1`), a place with no data `--sunken`, borders `--surface`, a hovered place keeping its color under a `--text` border, and an HTML key under it (the ends in mono, and **No data**); a place the outline has no shape for (a small country at 1:110m) is named under the map and left out of the scale; a map that can't load its outline says so and points at the table; by region it draws US states (compile adds a `geo.country` = `US` filter, which counts toward the query's five filters), by country the world. Its outlines are GeoJSON in `apps/web/public/geo` (`pnpm --filter @backcast/ui build:maps`, checked by `packages/ui/test/maps.test.ts`; attributions in its `NOTICE.txt`), fetched once per page on a map's first draw (`EChart`'s `map`), outside the proxy (`geo/` in its matcher) so share pages and workspace hosts get them. Under the map an `ol` lists the five largest places with their numbers and changes in words, a line says what no known place had, and **Show as a table** holds every place; the chart's `aria-label` names the largest. A `pie` is the same shares on ECharts (`PieChart` in `@backcast/ui`): a full pie, each slice in its `--viz-N` color, "Other" `--muted`, the share written on each slice of 5% or more in `--text` on a `--surface` halo, and the same legend (swatches in `--viz-N`). Bars by a breakdown with two to four metrics, or `vertical`, draw on ECharts (`BreakdownBarChart` in `@backcast/ui`, rows from `breakdownRows`, metrics from `barParts` in `lib/report-view.ts`): each metric in its `--viz-N` color, side by side or `stacked` (only when every metric drawn adds up, else side by side and the module says so), across with the largest at the top or upright, one value axis in the first metric's unit (a metric in another unit is left out and the module says so; the editor refuses one), keyed by `SeriesLegend`, every value unless a limit is set, each tooltip and table cell with its change in words, with a table of every metric under **Show as a table**; its CSV holds the rows drawn, every metric. One metric across stays the HTML list. A `funnel` chart (over time's **Chart** select, which then hides **Points**; 2 to 4 metrics) compiles to one total request and draws as an `ol` of steps (`Funnel`, `funnelSteps` in `lib/report-view.ts`): each step's name and total in mono with its change in words, a centered `--chart-line` bar against the widest step in the same unit, and from the second step "N% of <step before>" above it. The rate is a ratio of the two totals, shown only between two additive counts (`canShare` and unit `count`) of the same source; otherwise "No rate from <step>", the step before named without its source, as a share is only ever of its own source. Two steps of different sources (ADR 0042: `stepsCrossSources` in `lib/funnel-sources.ts`, a sourced key's source, a custom metric across sources its own) get no rate and "No share between sources (Google Ads, then Shopify)"; the editor names such pairs in an `info` `Alert` under the metrics (`FunnelSources`, `funnelCrossings`) and points at a custom metric. `e2e/funnel-sources.spec.ts` puts in a funnel of Google Ads impressions and clicks, then Shopify orders, per project, and checks both: `docs/screenshots/funnel-sources-{report,builder}-*`. A `combo` chart (over time's **Chart** select, 2 to 4 metrics) is one `ComboChart` in `@backcast/ui` on ECharts through the shared `EChart` (which reads `--viz-1` to `--viz-6`, `--chart-grid` and the text colors from its own element, so a brand theme and dark mode apply): each metric in its `--viz-N` color, its `lines` (default the last metric; the editor keeps one metric as bars) as lines over the rest as bars, one value axis per unit, named by its metrics, the second on the right without grid lines (`comboParts` in `lib/report-view.ts` leaves out a third unit and the module says so; the editor refuses one), each line compared as a dashed `--muted` line, as `LineChart`'s, bars not compared. Its key is `SeriesLegend` (squares for bars, lines for lines, "(right axis)", a dashed swatch for the compared days); its tooltip is built from text nodes. Tables put the change under each value (or, with `change_columns`, in a column after each metric, headed "% change" or "Change" with the metric's name `sr-only`, as `describeChange` or `differenceWords`, a percentage's difference in points) and a totals row from its own request in `tfoot`; `shading` gives each metric's cells `color-mix(in oklab, var(--viz-N) 6–36%, transparent)` against the column's largest shown value (`shade`, `columnMax` in `lib/report-view.ts`; totals unshaded, a pivot's cells against its largest cell); `labels` rename columns (and the CSV's), `number_style` and `decimals` pass `compact` and `decimals` to `formatValue` (`tableNumbers`). The editor's table settings after the metrics are `TableOptions` (`table-options.tsx`): **Sort by** and **Order**, **Look** (shading, change columns, **Change as**) and a `details` of each column's name, numbers and decimals; a table by a breakdown with `columns: { period }` is a pivot (`Pivot`, `pivotGrid` in `lib/report-view.ts`): one metric, named above the grid, a column per period and a **Total** column, the first column `sticky` while the rest scroll, rows sorted and cut from their own totals request as any table by a breakdown, cells from a second request by period (a missing cell is "–", never zero; no column for a period starting after `complete_through`), and with totals a `tfoot` of each period's total and the whole's. By day it reads at most `MAX_PIVOT_DAYS` (92) days; past that compile returns a `too_many_columns` note and the module says to pick weeks or months. It's never compared (the editor hides **Compared with** for it); printed, the grid isn't clipped (`print:overflow-visible`, the first column `print:static`); each half of the totals row shows if its own request answered; without its cells a pivot has no CSV rather than a different one. The editor's **Columns** select appears with rows by a breakdown and keeps one metric; the table region is focusable for sideways scrolling. Targets reuse `RunningTargetsList`, shared with the monthly report. Text is paragraphs as text, never HTML. Any module's optional `subtitle` is one `text-muted` line under its title (or heading), so a text module with a heading and subtitle is a section heading; the builder's panel lists **Section heading** after the module types, a preset that adds a text module titled "New section" and opens its settings (no module type of its own). A `column` module stacks modules inside its width (Signal's group): it has a `width` and an optional `divider`, no title or height, and any other module on its tab names it with `column` (`checkDefinition` refuses a column in a column or a name not on the tab). The tab's `modules` stay one flat list in order, so compile, CSV, templates and proposals are unchanged; `inColumns` in `lib/report-view.ts` groups a tab's runs for `ModuleGrid`, which draws a column as a cell of its width (`self-start`, `sm:border-l sm:pl-4` with the divider) holding its own 12-column grid, so a module's width in a column is a share of the column's. An empty column draws nothing. In the builder a column is a dashed box around its modules (the list "Modules in Column N", N its place among the tab's columns unless titled); Earlier and Later move a module among the modules in the same place (`moveModule`, `containerOf`, `modulesIn` in `lib/report-edit.ts`), a drop lands in the place of the module it's dropped by, or last in a column dropped on, and a leaf module's settings have **In a column**. A drag over a column itself outlines it in `action` (it goes in, last) instead of drawing the bar; a click or drag on a module in a column is that module's, not the column's. A module added while one in a column, or the column, is selected goes in that column (last, for the column). Removing a column puts what it held back on the page, in order, where the column was; **Duplicate** on a column copies what it holds too. When a copy won't fit (`noRoomToCopy` in `lib/report-edit.ts`: past `MAX_MODULES_PER_TAB`, a column counting what it holds), the selected module's Duplicate is disabled and a `text-text-2` note above the canvas, referenced by `aria-describedby`, says why. A column counts toward `MAX_MODULES_PER_TAB`. A starter or template tab added again, or a tab duplicated (`freshModules` in `lib/report-edit.ts`), maps `column` to the new ids. A selected column has only the width handle, since it is as tall as what it holds; a module in a column resizes against the column's own grid. A module in a column that no longer parses draws full width on the page, since its column can't be read from it.
- **Approximate values** (ADR 0035). A rate the catalog marks `approximate` (Google's search impression share and its lost shares, out of Google's estimate of eligible impressions; `isApproximate` in `lib/report-view.ts`) is shown with "≈" before it wherever a value is (`formatValue`'s `approximate` option): key numbers, tables, pivots, bars, funnels, chart tooltips, the Overview and the monthly report. A `KpiTile` gives the reason (`APPROXIMATE_NOTE`) as the value's `title` and as `sr-only` text; a table's column header and a pivot's metric name carry it as `title`. `e2e/approximate.spec.ts` reads the demo's share rows through a report per project, locked to one demo Search campaign, and removes the report after its run: `docs/screenshots/search-share-approximate-*`.
- Report tabs are links (`?tab=`) styled as a row of tabs and keep `c` and `internal`. **Print or save as PDF** calls `window.print()`; `print:hidden` drops the app around it.
- **CSV**. Each data module's card has a **CSV** link (`print:hidden`) to `/reports/<id>/csv?module=<id>&tab=&c=&internal=`, a route that runs the same tab with the same picks and writes the module's main answer, its comparison and a table's totals with `moduleCsv` (`lib/report-csv.ts`): exact decimals, and text starting `=`, `+`, `-`, `@`, tab or CR prefixed with `'`.

**Builder** (`/reports/<id>/edit`, `components/reports/report-builder.tsx`). **New report** on the list is a wide dialog: an optional **Name**, then a gallery of cards (`TemplateGallery` in `components/reports/template-gallery.tsx`) under **Start with** (Blank, All starters, then each starter, suited ones first, a warning-toned line under any the brand has no connection for), then a group per template source. Each card draws its first page (`lib/report-thumbnail.ts`: each module a block on the 12-column grid at its width and height, marked with its type's glyph, `ModuleGlyph`) and is a submit button sending `start=<key>`; its `::after` covers the card, and its accessible name is the card's name, the rest its description. One click makes the report; an empty name takes the card's (`startDefinition` gives "Untitled report" for Blank and "Report" for All starters). Enter in the name field doesn't submit, so a card is always picked. The action builds the definition with `startDefinition` in `lib/report-start.ts` (starters live in `@backcast/reporting`, written per brand type) and opens the builder. **Add tab** is the same gallery for one page (`AddTabDialog`): Blank, each starter's tab, then page templates; a starter's tab keeps its ids where free (`addStarterTab`), and an empty name takes the card's ("New tab" for Blank). The builder holds the whole definition in the browser; the pure edits in `lib/report-edit.ts` add, move and remove tabs, modules and filter controls (removing a filter drops modules' mentions of it). From the top: the name with **Save**, **Publish**, **History**, **Discard draft** and **View report**, a status line (`aria-live`) for what the page is doing by itself and why a change didn't happen, a Controls card (date range and comparison defaults, each with **Readers can change it**; filters added by dimension), a tab strip above the canvas (the tabs as underlined, pressed-state buttons in a group named "Tabs", 44 px tall, scrolling sideways on a phone, with **Add tab** at the strip's end; under it a group named "The <name> tab" with Rename, Earlier, Later, **Duplicate** and Remove tab; at `MAX_TABS` (12) Add tab and Duplicate are off and a note under the strip, which both buttons name with `aria-describedby`, says why), then the canvas: the open tab's modules drawn as the report draws them (`ReportCanvas` in `components/reports/report-canvas.tsx`), on the brand's data through `previewReportAction`, half a second after the last edit, one preview in flight, at their real widths and heights on the 12-column grid. Each module is a card with **Edit**; selecting one (a click on it, or Edit) outlines it and opens its settings in the panel beside the canvas (`ModuleEditor`, a `form` named "<Type> settings"; on a phone the panel is a sheet over the foot of the screen) with **Done**, and gives the card Earlier, Later, **Duplicate** and **Remove**. Every change applies at once; one that leaves the module incomplete waits in the panel with what's missing, and the canvas keeps the module as it was. From 640 px a card can be dragged (native drag and drop; not on a locked report): a 2 px `action` bar marks where it will land, and the drop calls `placeModule` in `lib/report-edit.ts`; Earlier and Later stay the way from the keyboard and on a phone. With nothing selected the panel shows the module library (`ModuleLibrary` in `components/reports/module-library.tsx`): a two-column grid of tiles, the module types then **Section heading**, each a small decorative SVG drawing in `--viz-1` and `--viz-2` (`--target` for a target's mark, `--border-strong` for the neutral parts) on `bg-sunken`, its name and its help line, and each a button named "Add <Type>" that inserts a module with suggested settings (`suggestedModule`: the brand's headline metrics for a module of numbers) after the selected one or at the end and selects it, then the Controls card. From 640 px a tile can also be dragged onto the canvas (native drag and drop, data type `application/x-backcast-library`; narrower, the drag is canceled and a tap adds): the canvas takes the drop from the drag's own types and data (`application/x-backcast-library-column` too for a column, which lands only on the page), so a drop counts from the first moment; from the frame after the drag starts, so nothing moves under the tile as the browser takes its picture, `ReportCanvas` gets it as `adding`, marks the landing place the way a moved module's is (the `DropMarker` bar beside a module, the `outline-action` outline over a column it would go into, never a column into a column), and shows a dashed strip under the page, "Drop here to put it last on the page", that turns solid `border-action` on `bg-action/10` under the pointer; an empty tab's message takes the drop too. Let go, the module goes in at that place (`dropModule`) through the same edit as a click, so it autosaves and selects the same way. The strip is `aria-hidden` and the tiles stay buttons, so the keyboard, a screen reader and a phone add by choosing a tile as before; a drag that ends anywhere else adds nothing. The metric picker is the picked metrics in order (move and remove buttons) and a select of the rest, catalog then custom. A disclosure holds the module's relation to the report's controls. The draft saves itself a second after the last edit and when the page is hidden (`autosaveDue` in `lib/report-autosave.ts`: not while a save is on its way, after a conflict, or while the name is empty or the definition has problems), saying "Draft saved." on the page; **Save** saves at once, said in a toast as **Publish**, **Restore** and every other press is, and lists any problems on the page. **Publish** (secondary, next to Save, disabled while there are unsaved edits) makes the saved draft the next version through `publishReportAction`; a line under the name says which version readers see, or that it isn't published yet. **History** is a dialog listing every kept save and publish (`reportHistoryAction`), newest first, each with **Restore** (`restoreReportAction`) except the current draft unless the page has edits that can't be saved. **Discard draft** (only once published) is a confirming dialog (`discardDraftAction`). Before either, edits that can be saved are saved first; edits that can't get a warning alert in the dialog saying they'll be dropped. Edits made while either is on its way stay on the page and save over the new draft (the replaced one stays in History). Every request (saves, Publish, Discard, Restore) goes through one queue, one at a time, each sending the `updated_at` the one before it left, so a change never conflicts with your own autosave. A failed save isn't retried until the next edit or **Save**. A refused change (someone saved first, or the report was deleted) stops saving: Save, Publish, History and Discard are disabled, the edits stay on the page, and **Reload the report** appears under the alert. The report's page reads `shownReport` (`lib/report-shown.ts`): the published version with a neutral **Version N** badge, or the draft with **Draft, not published**. Next to **Edit** it has **Duplicate…** (secondary, hidden in print), a dialog asking for the name ("<name> copy" to start) whose `duplicateReportAction` copies the draft with its starter, template and lock (`duplicateReport`), then opens the copy's builder; a blank name is a danger alert in the dialog. **Save** checks with `checkDefinition`, then `saveReportAction` checks again and saves only if nobody saved since the page loaded (`loadedAt`, the `updated_at` the last answer gave), else says who did. Leaving with unsaved changes asks first (`beforeunload`). **Delete…** is a confirming dialog. **Save as a template** (secondary, next to History; disabled while the definition has problems) is a dialog: a **Save** radio group (this page, the default, or the whole report), **Name** (the tab's, to start) and **What it's for**, which closes with a toast saying where it is (`saveTemplateAction`; a page stores the report's controls and that one tab, `templateDefinition`). Saved templates join the pickers through `templateChoices` in `lib/report-templates.ts`, the one place a template source beyond the starters is added: **New report** and **Add tab** list them as a **Your templates** group of cards after the starters (Add tab: pages only; `addTemplateTab` maps the page's control mentions onto the report's by kind and dimension and drops the rest). The Reports page lists them under a **Your templates** heading: name, a neutral **Page** or **Report** badge, what it's for and who saved it, with **Edit** (a dialog for name and what it's for, `updateTemplateAction`) and **Delete…** (confirming, `deleteTemplateAction`) for owners and admins (`canManageTemplates`). A plugin's templates (`hostReportTemplates`) follow under each library's name; a locked report's description ends "Locked: reports made from it keep to it." and the report made from it records the template (`reportTemplatesSource`, the plugin's name). On such a report the builder shows a bordered note above Controls ("This report follows a locked template…") and hides everything but the name, Save, Publish, History, Discard and the date and comparison selects: no **Readers can change** checkboxes, no filter add or remove, no tab or module buttons. Owners and admins (`canDetachReports`) get **Detach** in the note, a danger-confirmed dialog (`detachReportAction`); after it the whole builder is back at once. An unlocked report from a template with a newer version waiting (`waitingTemplateProposal`) shows a second bordered note, "**Template updated.** Its version N is waiting…", with **Review changes**: a dialog listing what would change (`proposalChanges` in `lib/report-proposal.ts`: controls, tabs, modules; starting values apart, with a **Starting values** radio group, "Keep this report's" by default), a warning-toned alert if unsaveable edits would be dropped, then **Use it** (primary, `useTemplateProposalAction`, through the same queue as Restore), **Keep mine** (secondary, `keepMineAction`) and **Cancel**. History labels template entries "Template update: version N" and ones still waiting (newer than the version the report follows, which `reportHistoryAction` returns as `follows`) "Template version N, waiting for review"; **Current draft** marks the latest entry that isn't a waiting proposal; an entry with nobody named and no template version says "by a removed member".

## Conversions

`/w/<slug>/b/<brand id>/conversions?month=YYYY-MM`: what the brand counts. At the top, after an optional **Reset the Dashboard for …?** choice (`DashboardChoice` in `components/conversions/brand-parts.tsx`, `?dashboard=ask|changed` after `changeBrandPart` and `resetDashboardToType` in `conversions/actions.ts`; `?dashboard=reset` is `SaidOnArrival`, a toast that then drops the parameter), the month picker and the line giving the brand's currency and time zone (set when the brand was added, not editable). Then the brand's halves, as sections only when it has them: **Online sales** (`#online-sales`, with **Purchases from ad platforms**) and **Leads** (`#leads`, with **Google Ads leads** and **Lead events from Google Analytics**). A missing half is a dashed **Add online sales** / **Add leads** button (`withPart` in `lib/business-types.ts`); a present half has **Remove** only when the other half exists, so a brand keeps one. An off half also hides its checkboxes in the action tables. Last, **Ad platform conversion actions**: what the brand's ad platform conversions are made of, for one complete month (default: the last), from `conversionBreakdown` in `@backcast/semantic` (the conversion re-cut, complete days only, values converted per day). One card per Google Ads and Meta account in reports: chips per category, then a table of actions (category badge, **Uncategorized** in the warning tone, count, share, value) with a total and how many are purchases. Under Google's table, `reconciliation` in `lib/conversions.ts` checks the actions against Google's own total at the printed precision: parts above it are secondary actions (said, not flagged); parts below it by more than half a percent or one conversion are flagged in a warning. Meta's overlapping types (one source's view of a standard event, custom conversions) sit in an **Other types Meta reports** disclosure, listed but not added up. Names are platform data, rendered as text. The table region is focusable for sideways scrolling on a phone.

**Purchases from ad platforms** (ADR 0016). A card in the Online sales half says what attributed orders and revenue come to with the brand's chosen purchase actions (`getPurchaseActions`, read through `queryMetrics` on the attributed scope), or warns that none are chosen, so they have no source. `doubleCounts` in `lib/conversions.ts` lists chosen actions that count the same purchases twice: two of Meta's types of one event (certain), a Meta custom conversion beside another chosen type, or two Google Purchase actions on one account (possible). Owners and admins tick actions in the tables (every row, Meta's other types too) and save with the form at the foot of the page; the checkboxes and a hidden list of the actions shown join that form through their `form` attribute. `savePurchaseActions` checks the role in the same transaction, keeps saved actions the page didn't show, and `setPurchaseActions` in `@backcast/db` refuses an action on a connection that isn't one of the brand's Google Ads or Meta accounts. Chosen rows carry a **Counts as a purchase** badge for everyone.

**Lead events from Google Analytics** (`#lead-events`), in the Leads half, shows with or without ad accounts, so a brand on GA4 alone reaches it: owners and admins tick which GA4 key events count (from those its GA4 reported in the last 90 days), and add names it hasn't reported yet one at a time (`LeadEventsForm` in `components/conversions/`, saved by `saveLeadEvents` in `conversions/actions.ts`). Each added name is checked against `EVENT_NAME` as it's added, with the problem announced in `#lead-error`, and shows as a removable chip. A reported name typed in ticks its box instead. Members read the list.

## Brand settings

`/w/<slug>/b/<brand id>/settings`: how the brand looks. Owners and admins change its name, theme and logo; members read them. What the brand counts (its halves, their sources, the reporting currency and time zone) is on **Conversions**, which a line at the top links to.

## Brand Overview

`/w/<slug>/b/<brand id>` is one brand's Overview. It shows eight tiles, chosen by the brand's kind of business (`OVERVIEW_TILES` in `apps/web/lib/overview.ts`). An online store gets revenue, orders, average order value, sessions, spend, ROAS, cost per order and click-through rate. Lead generation gets leads, cost per lead, sessions, spend, clicks, click-through rate, organic sessions and search clicks. Both gets revenue, orders, ROAS, leads, cost per lead, sessions, spend and click-through rate. Below them is a chart of one metric. Selecting a tile charts that metric.

- **Dates.** Every range ends by yesterday in the brand's reporting time zone, so it covers complete days only. The default is last month, because agencies report by the month.
- **Comparison.** The previous period or the same days last year, row for row, as the query API returns them. Each change shows an arrow and a word ("better", "worse"), judged by the metric's direction in the catalog, so color is never the only signal. A neutral metric (spend) says "up" or "down" in plain text instead, since more spend isn't good or bad news by itself.
- **Honest gaps.** A metric with no source in the warehouse yet shows "No source yet". A metric with no rows shows "No data", never zero; a period entirely before the install's data retention limit shows "Removed by the data retention setting (N months)" instead (ADR 0025). The query's warnings appear above the tiles in plain words. The page states the currency, time zone and last complete day.
- **Charts.** `LineChart` in `@backcast/ui` loads only the ECharts parts it uses, renders SVG, and takes its colors from the CSS variables, so dark mode follows. Every chart has a table of the same numbers under "Show as a table".

The page reads through `runQuery` from `@backcast/semantic`, in process, inside `inWorkspace`. It never calls the HTTP API. Numbers are formatted by `formatValue` in `@backcast/ui`, in the reader's language (from `Accept-Language`) and the brand's currency. A count is always a whole number, in full and in an axis's short form below a thousand (a platform's modeled conversions can be fractional), and a count chart's axis steps by whole numbers (`minInterval`).

## Brand pages

A brand's pages are in the menu (see Layout), not in tabs on the page. Each page checks the brand
itself; one the person can't open is a 404.

## Fields

`/w/<slug>/b/<brand id>/fields` lists the brand's custom fields (ADR 0014), its own and the
workspace's it inherits, each as a card: what it resolves to over the last 30 complete days
(spend, share and clicks per value, and the spend with no value with up to three example campaign
names), its rules in words under a disclosure, what it reads and what reads it. Badges say
**Off**, **Workspace field** or **Changed for this brand**.

The page is tabbed (`LinkTabs` in `components/link-tabs.tsx`, the same row as Settings' tabs: a
`nav` of links, the open one `aria-current="page"`, scrolling sideways on a phone). `?tab=` picks
one (`lib/fields-tabs.ts`): none is **Fields** (the field cards, with **New field**, templates and
**Copy from a brand** in the page header), `lookups`, `metrics` (**Custom metrics**) and `sources`
(**From your sources**); anything else is Fields. The server loads only the open tab's data. A
`?draft=<id>` the person can open lands on its kind's tab whatever `tab` says (`draftHref` in
`lib/assistant/chat.ts` writes `?tab=…&draft=…#…`); a draft that's gone says so on the tab asked
for.

Owners and admins add a field with **New field** and change one with **Edit rules**, both a modal
`<dialog>` (full screen on a phone, two columns from `lg`): name and key, the rule editor, the
fallback, and the preview beside it. The preview runs `fieldValues` from
`@backcast/semantic/fields` in the browser over `campaignTotals`, the same evaluator the query
uses, so it recomputes on every keystroke without a request. Problems (`draftProblems` in
`lib/fields.ts`) show under the control they're about with `aria-invalid`; until Save is pressed
only what's typed wrong shows, not what's still empty, and Save waits until there are none. The
server checks again (Zod in `@backcast/core`, references in the db helpers). Rules move with up
and down buttons, since order is meaning. The switch on each card turns a field on or off; a
brand's own field can be removed, and one that overrides a workspace field is reset instead. Every
action checks the role and the brand in the transaction that changes the field, and a
`FieldRuleError` comes back, after the rollback, as the dialog's error or, from a card's button, a
toast.

The e2e spec makes one field per Playwright project, keyed `e2e_fields_<project>_channel`, and removes
it at the end.

**Field templates** (ADR 0045, amended at build), a secondary button before **New field**, opens
`FieldTemplates` (`components/fields/field-templates.tsx`): a `Modal` listing `FIELD_TEMPLATES`
from `@backcast/core/field-templates`, each row its name and what it groups by, with **Use** (named
"Use <template>"), a `FieldEditor` trigger whose `start` fills in the template's name, key
(numbered past a key the brand has) and rules; the editor's title is "New field: <template>". The
editor opens over the list, and the list stays open when it closes (`Modal` ignores a nested
dialog's `close`). `e2e/field-templates.spec.ts` saves Funnel stage per project, keyed
`e2e_ftemplates_<project>_funnel`: `docs/screenshots/field-templates-{list,editor}-*`.

**Fields over a source's own dimensions** (ADR 0043): the
condition and output pickers list every column dimension the brand's sources carry, labeled with
those sources (`brandDimensions`), after the campaign fields, and the output can be **A field as
it is**. The preview lists each dimension the field reads over the same 30 days, a table per
dimension and source, each by its own ranking input
(`rankedValues` in `@backcast/semantic`, through `lib/field-previews.ts`), never added across
sources. The page loads the dimensions its fields already read; one a rule has just picked comes
from the `previewDimension` action, a read an operate-as session may run.
`e2e/field-dimensions.spec.ts`: `docs/screenshots/fields-dimension-*`.

**Lookups** (`#lookups`, ADR 0043) follow the field cards.
`loadLookups` (`lib/lookups-data.ts`) reads the brand's own lookups, archived ones too, with their
entries, change logs (in words by `changeLines` in `lib/lookups.ts`), who made and changed each,
and the fields that read each; `lookupSources` lists the brand's sources in reports with the
dimensions their bindings carry, and an ad platform's campaign name. **New lookup** is a modal
`<dialog>` (`lookup-new.tsx`): source, dimension, name, key, and the fallback (`FallbackPicker`).
Each `LookupCard` edits a draft (name, fallback, entries) saved whole by **Save lookup**: a filter
box, the entries table (100 rows shown, **Show more**), inside a scrolling region, rows with
problems marked by `entryProblems`, and **Paste or import a list** (`previewImport`: tab or CSV,
header skipped, merge or replace, a preview before it touches the draft; 2 MB at most).
**Download CSV** (`entriesCsv`) guards a cell a spreadsheet would run. The actions
(`lookup-actions.ts`) check the flag, the role and the brand in the transaction; an operate-as
session may make and edit, not delete. The card's change log has **Undo** on each change `stateBefore` (`lib/lookups.ts`) can reverse
(an edit or import, with it and every later change listed in full); `undoLookupChange` saves the
lookup as it was before it. **Copy to another source** reuses the New lookup dialog (`copyOf`),
offering the other sources and keeping the dimension where they have it (`copyLookup`). **Save as
template** (`shareLookup`) copies it to the workspace (null `brand_id`); a brand's inherited
workspace lookup shows read-only with **Change for this brand** (`overrideLookupTemplate`), and
an override has **Reset to the workspace's** (`resetLookupToTemplate`, `resetLookup` in
`@backcast/db`) in place of Delete. The field editor's context gets each lookup compiled
(`compileLookup`), labeled "(lookup · source)", so a rule reads it and the preview evaluates it
as queries do.

**Values without a name** (`lookup-unnamed.tsx`) is a `<details>` that, when opened, runs the
`unnamedLookupValues` action (a read, so an operate-as session may run it): `unnamedValues` in
`@backcast/semantic` over the last 90 complete days, a table of value, measure and days seen, the
share unnamed above it, and a name box per value (beside it from `sm`, under it on a phone) that
adds the value to the draft. **Download unnamed** (`unnamedCsv`) leaves the names blank.
`e2e/lookups.spec.ts` makes one per project and theme:
`docs/screenshots/lookups-{new,card,unnamed,log,template}-*`.

In reports, the builder's breakdown and filter pickers list lookups after the fields
(`pickerLookups` in `lib/lookups-data.ts`: not archived, a workspace one only where the brand has
its source), labeled "Funnel step · Google Analytics 4, from Event". The report page, its CSV, a
preview and a share page name dimensions by `brandDimensionNames`, fields and lookups together.
A raw value a lookup has no name for (`meta.lookups[].unnamed`, `unnamedIn` in
`lib/report-view.ts`) keeps its value and gets a "no name yet" mark after it in a breakdown's bars
and a table's row header (`NoName` in `components/reports/report-modules.tsx`), after a real space
so it reads as its own words: a `text-action` link to the Fields page's Lookups tab (`?tab=lookups`) for an owner or
admin (`ViewContext.unnamedHref`, set on the report page and the Overview), muted text for everyone
else and on a share link. A filter control by a lookup lists its names first, then its unnamed
values, each alphabetical, with the same muted mark (`FilterChoice.unnamed` from `filterChoices`).
`e2e/lookup-reports.spec.ts` reads a table by the demo's `funnel_step` lookup, and its filter:
`docs/screenshots/lookups-{report,filter-unnamed}-*`.

A source's picked fields (ADR 0044) join the same pickers: a
picked metric under its source with the source's own (`reportMetricOptions`, from
`brandPickedMetrics` in `@backcast/semantic`), "Quote value · Google Analytics 4", and a picked
dimension after the fields (`pickerPickedDimensions`), "Form ID · Google Analytics 4";
`brandDimensionNames` names a picked dimension by its platform's label, and a module's answer
names a picked metric from `meta.picked_fields`. A module whose answer warns `overlapping_values`
has no totals (`withoutOverlapTotals` in `lib/report-run.ts`), on the page and in its CSV, and
`picked_dimension_missing_connection` is a notice naming the account. `e2e/source-field-reports.spec.ts`
reads the demo's quote value and event count by form: `docs/screenshots/source-fields-report-*`.

**Custom metrics** (ADR 0044, Decision 9): the Fields page's **Custom metrics** section (`MetricsSection`,
`components/fields/metrics-section.tsx`). Each card (`MetricCard`) shows the value over the 30
days through `runQuery`, formatted by its unit, a badge naming every source it reads, its key
(`metric.<key>@<source>`, or `metric.<key>` across sources, ADR 0045), its steps in words (`definitionText` in `lib/metric-builder.ts`), who
made and changed it, its change log, Archive and Restore, and **Delete metric** only while
`readersOfMetric` finds nothing reading it. **New metric** and **Edit** open `MetricBuilder`
(`components/fields/metric-builder.tsx`): name and key, direction, **Its value is**, and **How**:
**Filter a metric** (a metric picker grouped by source, then the team's custom metrics,
and a fieldset of conditions per source the metric reads, all or any) or **Calculate** (first,
operator, second, each a metric or a number, then a scale). Every change to its steps asks the
server (`previewMetric`, `builtMetricKey`) what it would save as, after a short pause: the key, its
sources and what it adds up, which fills the unit until the team picks one, in a line under the
steps: "Saved as `metric.<key>@<source>`, a metric of Google Ads", or `metric.<key>` and every
source's name once it reads several (ADR 0045). `addMetric` always saves a custom metric. Steps the builder can't take apart (`draftSteps` null) show in
words, with only the name, unit and direction editable. `e2e/custom-metrics.spec.ts` builds a
filtered metric and one over two sources per project, keyed `e2emetrics_<project>_…`:
`docs/screenshots/custom-metrics-{builder,card,across-sources}-*`. **Metric templates**, a secondary
button before **New metric**, opens `MetricTemplates` (`components/fields/metric-templates.tsx`,
ADR 0045 amended at build): a `Modal` listing `MetricsData.templates` under Paid, Store, Email and SMS,
each a row with its name and formula, and **Use** (named "Use <template>" for screen readers) or, in
`text-muted`, what to connect ("Connect GA4 to use"). **Use** moves the same dialog on to the
template's form, its title the template's name (focus moves to it): **Name** and **Key** (the
template's id, numbered past a key the brand has), a fieldset **Add up these ad platforms** of 44 px
checkbox rows, all ticked, and **Back** and **Save metric**, which calls `addTemplateMetric`.
`e2e/metric-templates.spec.ts` saves ROAS (Shopify sales) per project, keyed
`e2etemplates_<project>_…`: `docs/screenshots/metric-templates-{list,sms,form}-*`. In reports, the picker lists them under
**Custom metrics** (`CUSTOM_METRICS_GROUP` in `lib/report-metrics.ts`), and `metricNames` names
each from `meta.metrics`, "Brand spend · Google Ads", as a sourced key is named;
`e2e/custom-metric-reports.spec.ts` reads one in key numbers, a table and its file:
`docs/screenshots/custom-metrics-report-*`. A target on one is offered under the same group,
named "… from Google Ads" (`customMetricInfo` in `lib/target-progress.ts`), and paced only when
its steps add up over days (`isCumulative`); `e2e/custom-metric-targets.spec.ts` reads one on an
engagement: `docs/screenshots/custom-metrics-target-*`.

An AI draft of a custom metric (ADR 0037) shows in the assistant as `DraftCard` under its answer
(`components/assistant-chat.tsx`): a `section` named "AI draft: <name>", `border-warning-border`
on `bg-sunken`, "AI draft · custom metric" (or "· lookup", "· target", "· field" or "· field change", `DRAFT_KIND_WORDS`) in `text-warning-text`, the name, the summary, a flag
count, **Open** (a small primary link that closes the chat) and **Discard**, which becomes
"Discarded." On the Fields page, `?draft=<id>` puts `MetricDraftPanel`
(`components/fields/metric-draft.tsx`) above the custom metrics: a `section` named by the draft's
name in an `h3`, `border-warning-border` on `bg-surface`, who drafted it, the summary with flagged
numbers marked as the chat marks them, and **Discard** and **Review and accept**, which opens
`MetricBuilder` with `draft` (title "Review the draft", **Accept**, and a checkbox row vouching for
flagged numbers in the name). A draft that can't be opened, of either kind, is one `info`
`Alert` under the page's intro.
A lookup draft (`lib/lookup-drafts.ts`) opens in `LookupCard`'s draft mode instead: a new lookup as
a card of its own above the others, with a **Key** box and no download, copy, archive, history or
delete; names for a lookup on that lookup's card, put first, its entries then the drafted ones. An
**AI draft** `warning` badge, a banner (`border-warning-border` on `bg-sunken`) with who drafted it,
the summary with flagged numbers marked, what it adds and how many it named that someone named
since, an "AI draft" line under each drafted name (and that its number couldn't be checked, while
left as drafted), a checkbox row vouching for flagged names, and **Discard draft** and **Accept**
(`acceptLookupDraft`) in place of Discard and Save lookup. `e2e/lookup-drafts.spec.ts` seeds its
drafts per project and theme, keyed `e2eld_<project>_<theme>_…`:
`docs/screenshots/lookup-draft-{new,names}-{light,dark}-*`. Its card in the chat opens at `#lookups`
(`draftHref`), and `e2e/assistant-drafts.spec.ts` drafts one with the stand-in model, keyed
`e2eld_<project>_assistant`: `docs/screenshots/assistant-lookup-draft-card-{light,dark}-*`.
`e2e/assistant-drafts.spec.ts` drafts with the stand-in `e2e-draft` model per project, keyed
`e2edrafts_<project>_…`: `docs/screenshots/{assistant-draft-card,fields-metric-draft}-*`.
A field draft (`lib/field-drafts.ts`, kinds `field` and `field_change`) opens on the Fields tab at
`?draft=<id>#field-draft`: `FieldDraftPanel` (`components/fields/field-draft.tsx`) above the field
cards, a `section` named by an `h2` ("New field: <name>" or "Change to <name>"),
`border-warning-border` on `bg-surface`, who drafted it, the summary with flagged numbers marked,
the rules in words on `bg-sunken` (a change shows "Rules now" beside "As drafted", two columns from
`sm`), and **Discard draft** and **Review and accept**, which opens `FieldEditor` with `draft`
(title "Review the draft", **Accept**, and a checkbox row above the footer vouching for flagged
numbers in the name or a value while left as drafted). A change whose field was saved since shows a
`warning` `Alert` and no **Review and accept**. `e2e/field-drafts.spec.ts` seeds its fields and
drafts per project and theme, keyed `e2efd_<project>_<theme>_…`:
`docs/screenshots/field-draft-{new,change}-{light,dark}-*`. Its card in the chat reads "AI draft ·
field" or "· field change" and opens at `?draft=<id>#field-draft` (`draftHref`), and
`e2e/assistant-drafts.spec.ts` drafts one with the stand-in model, keyed `e2efda_<project>`:
`docs/screenshots/assistant-field-draft-card-{light,dark}-*`.
A target draft (`lib/target-drafts.ts`) opens on its engagement's page at `?draft=<id>#targets`:
`TargetDraftPanel` (`components/target-draft.tsx`) at the top of `TargetsCard`, a `section` named
by the target in words in an `h3`, `border-warning-border` on `bg-surface`, who drafted it, the
summary with flagged numbers marked, the metric's last complete month or quarter measured as a
target would be (`lastPeriodText`), whether it was drafted internal or shared, then `TargetForm`
with `draft` (filled in, ids prefixed `draft-target-`, **Accept** calling `acceptTargetDraft`, which
toasts and drops `?draft` itself, since accepting re-renders the page without the panel) and
**Discard draft**. A draft that can't be opened there is an `info` `Alert` under the card's title.
`e2e/target-drafts.spec.ts` seeds an engagement and its drafts per test, named "E2E target draft
<project> …": `docs/screenshots/target-draft-{light,dark}-*`. Its card in the chat opens on the
engagement's page (`draftHref`, from the card's `engagementId`), and `e2e/assistant-drafts.spec.ts`
drafts one with the stand-in model on an engagement named "E2E assistant target <project>":
`docs/screenshots/assistant-target-draft-card-{light,dark}-*`.

**Reports with sources and custom metrics** (ADR 0042, step 6; ADR 0045). A report module takes
sourced keys (`spend@meta-ads`) and custom metric keys (`metric.<key>@<source>`, `metric.<key>`),
all of them or none, as one query reads them. `metricInfo` (`lib/report-view.ts`) labels a sourced
key "Spend · Meta Ads"; a custom metric's label and direction, and a sheet's column's name, come
from the module's own answers (`metricNames`, from `meta.metrics` and `meta.custom_metrics`), which
`ModuleView` passes down as `ViewContext.metrics`. A custom metric across sources is named by its
label alone, with no mark and no parts. The CSV names each source in brackets (`fileLabel`). The
builder's picker (`reportMetricOptions`, `lib/report-metrics.ts`) groups options by source, then
sheets, then **Custom metrics**; no bare key is offered. `e2e/report-sources.spec.ts` makes a custom
metric across sources and a report per project and takes them out after:
`docs/screenshots/report-sources-*`.

With the flag on, the starters and the Dashboard read the brand's sources: `starterContext`
(`lib/starter-sources.ts`) gives `StarterContext.sources`, and `sourceTab` (`@backcast/reporting`)
rewrites each starter module from it, a module per source where a metric has several (ADR 0042,
Amended at build 22 to 24). `loadDashboard` resets an unedited Dashboard to the starter for the
brand's sources when it's opened (`refreshDashboard`). Backcast offers no blends (ADR 0045).

Beside **New field**, when the workspace has another brand, **Copy from a brand** opens the shared
`Modal` (`CopyFields`): a brand select and a **Replace fields this brand already has** checkbox.
A copy closes it and says what it did in a toast (`copiedText`); an error stays in the dialog. A
brand's own field card has **Use for every brand**, confirmed inline like Remove, which makes it the
workspace's (`makeFieldTemplate`) and says so in a toast.

## Efforts

`/w/<slug>/b/<brand id>/efforts` lists the brand's efforts (ADR 0011): every campaign and flow
discovery found, and any made by hand. With no filter in the URL it shows the efforts not in an
engagement when there are any, and all of them otherwise. Filters (engagement or none, channel,
status, running between two days) are a GET form, so a view is a URL. It shows the first 500. Effort names are platform data and are rendered as text only.

Owners and admins tick efforts to assign them to an engagement (or none), archive or restore them,
and open **Edit name and dates** on one. The tick boxes join the bulk form through its `form`
attribute, so each row's edit form isn't nested in it. Members see the list only. Every goals
server action goes through `changeGoals` in `lib/goal-change.ts`: it checks the role and the
brand in the same transaction as the change, and turns the goals helpers' `GoalRuleError` into
the form's error after the transaction has rolled back. A refused edit gives back what was typed.

The e2e spec works on fixture efforts and engagements of its own, one set per Playwright project
(`e2e/goal-fixtures.ts`). The efforts are made by hand and rest archived, so the default views and
their screenshots never show them.

## Engagements

`/w/<slug>/b/<brand id>/engagements` lists the brand's engagements with their dates and active
effort counts, archived ones under their own heading, and, for owners and admins, a form to add
one. Adding one opens its page, `/engagements/<id>`: the dates, the active efforts in it (text
only), and for owners and admins an **Edit engagement** disclosure to rename it, set its dates and
archive or restore it. Efforts are assigned on the Efforts page, which the engagement page links
to twice: **Add efforts** (`?engagement=unassigned&assign=<id>`, which picks it in the bulk
bar) and **Remove efforts** (`?engagement=<id>`). The actions go through `changeGoals`, like the efforts ones.

The e2e spec makes its engagements through the app with names starting `E2E created (<project>)`
and removes them on reset; it never resets the fixture efforts, which the efforts spec may be
changing at the same time.

## Targets

The engagement page has a **Targets** card (`components/targets-card.tsx`, a server component).
Each target reads as a sentence ("Reach $25,000 revenue each month") with the value in force on
the brand's today, an **Internal** or **Shared** badge, and **History** from
`listTargetVersions`. Below the sentence, its progress (`lib/target-progress.ts`, pure rules in
`@backcast/goals` `progress.ts`): a status badge (On track, Off track, Met, Missed, No data yet:
icon and word), the numbers in words ("$13,000 of $25,000 so far, Nov 1 – 15. $12,500 by now is on
pace."), and for metrics that add up over days a bar with a tick where pace is (decorative: the
words carry it). Owners and admins get **Change** (a new value from a day, share it
or make it internal, delete) and **Add a target**. Showing a target to the brand and deleting one
each need a ticked box, checked on the server too. The metric list is the catalog, passed in from
the server because client components can't import `@backcast/db` or `@backcast/semantic`; the server
action checks the metric against the catalog again. The card takes an engagement or an effort as
its owner, though only the engagement page uses it so far.

**Targets by source** (ADR 0042, step 7). The metric list is
`targetMetricChoices` (`lib/target-progress.ts`): the report builder's options without the bare
keys, in `<optgroup>`s by source, then **Custom metrics**, so a new target always names its source
or is a custom metric (`targetKeyAllowed` in `lib/targets.ts`, checked again on the server, with a
custom metric checked to be the brand's own and not archived). A sourced target reads "Stay below
$5,000 spend from Meta Ads each month"; a custom metric across sources is named by its label
(`loadTargetNames`). A target still on a bare key that reads several sources for the brand shows
`source_required` in words instead of a status: which sources it added, and that one source or a
custom metric measures it. The report targets
module and the monthly report's Targets card (`RunningTargetsList`) read the same way.
`e2e/target-sources.spec.ts` puts in an engagement and a custom metric per project (keyed
`e2etarget_<project>_…`, a prefix no other spec clears) and takes them
out after: `docs/screenshots/targets-sources-*`.

**Targets on efforts** (ADR 0042, items 60 to 64). In the form, **Counts** comes before
**Metric**: picking **Only this engagement's efforts** swaps the list for `effortMetricChoices`
(`lib/target-progress.ts`; the select is remounted so a pick only the other list had isn't kept)
and puts `EFFORT_METRICS_NOTE` (`lib/effort-note.ts`) under it as the select's description: only
what the campaigns, sends and flows report, never a store-wide number. The list is each such
metric per source, then **Across the efforts' platforms, with each one's part**
(`EFFORTS_GROUP`): the bare keys, which for efforts mean their links added across platforms. `effortKeyAllowed` (`lib/targets.ts`) checks it again on the server.
A target on efforts across several platforms adds "Parts: …", one per platform; one on a store-wide metric says why in words.
`e2e/effort-targets.spec.ts` puts in an engagement per project and moves two demo efforts (a
Google Ads and a Meta Ads campaign's, a different pair per project) into it, then puts them back:
`docs/screenshots/targets-efforts-*` and `targets-efforts-form-*`.

**What the move to sources left** (ADR 0042, step 9; gone in ADR 0045). Nothing rewrites saved
reports, templates or targets to sources any more, and no blend is offered in their place. A
module whose query is refused with `source_required` (a metric saved without its source) says to
pick a metric (`pickAMetric` in `lib/report-run.ts`): `e2e/template-sources.spec.ts` makes a
report from a template that reads revenue and sessions bare, per project:
`docs/screenshots/template-sources-pick-*`. A module saved with `offered_blends` still
opens, and nothing shows them. History still names Backcast's own entries "… by Backcast", and a
target's **History** lists its change log after its values ("Backcast set it on the one source it
read: Revenue · Shopify.").

## Connections

`/w/<slug>/b/<brand id>/connections`, linked from the brand's menu, lists the brand's connections:
the platform, the account's name and id, its time zone and currency, and each stream's state, last
clean sync and the day it's complete through. A connection whose every login needs signing in
again says "Needs a login", since nothing syncs without one (ADR 0010). One with no login at all
(the demo's) never does, and never counts as down. Once it has data it says "Loaded" (neutral,
kind `loaded`, which MCP's `sync_status` reports too); before that "Not synced yet", and paused
"Paused". A note says it doesn't sync, and that its data stays in reports when it has some and
is used in reports (`connectionKind`, `connectionState`, `loginNote` and `streamState` in
`lib/connections.ts`; Health's "Needs a login" filter leaves it out). Account names come from the platforms and are
rendered as text only. Each card's `<li>` has the id `connection-<id>`, which Health links to. A
connection that has never synced, and that the worker would sync (`syncBlocked` says nothing),
says under its name "Its first sync starts on its own within a few minutes." (`firstSyncNote`),
so a new one doesn't look stuck and nobody needs to press **Sync now**.

**Shopify reconnect.** Until 2027-04-01 (`shopifyReconnectOpen`), a Shopify connection whose only
working logins are sign-ins with a non-expiring token that the next sync can't swap by itself (the
app was removed, the connection is paused, or Shopify refused the swap) gets a plain text-2 note
on its Connections card (text-xs in its Health row's State cell, under the login note): "Reconnect to keep this store syncing." The
link (`shopifyReconnectHref`) opens the Shopify sign-in with the shop filled in, and carries the
store's name in an `sr-only` span so a list of them reads apart. Only owners and admins, who can
reconnect, see the note; for anyone else the page doesn't open credentials to look. The ids come
from `shopifyConnectionsToReconnect` in `@backcast/db`, which never returns credentials.

**Last error.** When a stream's last run failed, the card shows the newest such error: when, which
stream, and a fixed sentence for its code (`SyncErrorNote`, `syncErrorWords` in
`lib/connections.ts`). The worker stores the code in `sync_state.last_error` with
`last_error_at` (migration 0031): `syncErrorCode` in `apps/worker/src/sync.ts` maps the SDK's error
classes, and the worker's own failures (no login left, bad config, no account time zone, a held
restatement, a wh load) have codes of their own. With no login left, the code is `access_denied`
when the platform refused every linked login for this account, this run or when a skipped
login's link last failed (`connection_logins.last_error`), with no login needing reauth: its
access needs restoring, and a refusal backs off only that link, never the login. A login only
waiting out its own quota counts neither way between those two. Otherwise it's `no_login` (`noLoginLeftCode`). But when a login tried spent its own quota (Meta's error 17), or a skipped login is still waiting out one, and no linked login needs reauth, the streams don't fail: they are `quota_exhausted` until the first of those quotas refills, the platform's reset or an hour (`loginQuotaWait`), and keep their last error. The error's message is never stored: platform
errors can quote request bodies, account data or tokens, and the column's check refuses anything
but a code. A failed run sets it, a clean run clears it, and a run that only waited out a quota
leaves it.

Two switches per connection (ADR 0004): **Load new data** (`enabled`) pauses or resumes syncing,
and **Use in reports** (`in_reports`) leaves its data out of queries without touching what's
loaded. They're plain form buttons with `role="switch"` (`SwitchForm` in `components/action-forms.tsx`,
as every switch that saves at once is), so they work without JavaScript, and a toast says what
changed. Owners and admins can change them; members see "On" or "Off". The server action checks the
role itself on every call.

**Conversion metric** (owners and admins, Klaviyo only) links to
`connections/<id>/conversion-metric`. That page lists the account's metrics fresh, through the
connection's first working login (`metricChoices` in `lib/klaviyo-metrics.ts`), in a native
select. The first choice is "Placed Order (the default)" when the account has one, and "Choose a
metric", with a warning, when it hasn't. Metric names come from Klaviyo and are shown as text
only. The server action lists the metrics again and accepts only an id among them. It merges the
id into the connection's config and, when that changes the config, clears the streams' cursors so
the history is read again (`setConnectionConfig`). A Klaviyo card whose last error is
`platform_refused` links there too: an account with no Placed Order fails that way.

**Sync now** (owners and admins) is offered where the worker would sync the connection: a
platform it runs, loading data, and a working login that isn't backing off after a failure
(`syncBlocked`, from `listBrandConnections`' `logins.ready`). It queues the connection's
`sync.connection` job through `queueSync` in `@backcast/db`, the helper the dispatcher uses too: the
same singleton key and workspace group, so it never piles up or runs twice at once. The web app
holds a small pg-boss brand for sending only (`lib/jobs.ts`, kept on `globalThis`), and creates
the queue with the worker's options (`createSyncQueue`) so a sync can wait for a worker that hasn't
started yet. A toast says it's queued, not that it's done; a failure to queue is logged, said plainly
and offers **Try again**.

**Backfill…** sits under Sync now, offered to the same people in the same cases, here and on
Health. It opens the kit's `Modal`: four
quick choices as `aria-pressed` buttons, then First day and Last day date inputs bounded to twelve
months back through yesterday in the brand's zone (`lib/backfill.ts`), and **Queue backfill**. The
server action checks the role, `syncBlocked` and the range again, then calls `queueBackfill`,
which sends a `sync.connection` job with `from` and `to` under the same singleton key and group as
a sync. A wrong range or a job already waiting is said in a danger alert inside the dialog; once
queued, the dialog closes, focus returns to the button, and a toast says so.

**Remove…** (owners and admins) opens an inline confirmation in the card, a `<details>` like
removing a member, so it works without JavaScript and never uses a browser dialog. The button says
**Remove connection and its data**, because the two can't be parted: every raw, wh and sync table
references the connection with `on delete cascade`. `removeConnection` in `@backcast/db` marks the
connection removed (`removed_at`, migration 0033, which also keeps loading and reporting off for
good), so it leaves the page, reports and syncs at once. It deletes its effort links and login links
and, when the box is ticked (the default), the logins no other connection uses and nobody signed in
with in the last hour (one may be in the account picker), with their sealed credentials. It locks
those logins, the connection and the efforts it fed first, in that order, so a discovery, a merge or
a new link can't slip in. The action then queues `connection.purge` (issue #25): the worker deletes
the connection's raw and wh rows a table and a month at a time, each in its own transaction, then
locks the connection and any efforts a late discovery linked, deletes it and settles those efforts.
A sweep sends the job again every 15 minutes for removed connections still there. While a purge is
pending, connecting the same account to the brand again says to try again in a few minutes
(`ConnectionRemovingError`). `settleRemovedEfforts` in `@backcast/goals` then, in the same transaction, deletes the
efforts that held only that one campaign and are still as discovery left them (discovered, active,
unassigned, no target, never renamed, merged into, dated, owned, budgeted or given a goal type), and
redates the ones left from the campaigns they still hold unless a person set their dates. The
server action checks the role on every call. To keep the data, the copy points to **Load new
data**.

With a platform picked, `connections/new?provider=<id>` lists the workspace's saved logins for it
first (`listLogins` in `@backcast/db`, working ones first, then most recently changed; never their credentials): a working one links
straight to its picker, one needing a sign-in is shown without a link. A login is labeled by the
account it reaches when there's one, else "<Platform> login", so labels can repeat: each row, and
the picker's **Login** line, says when it was saved, to the minute in the brand's zone, and how
many connections it serves (`savedLoginDetail` in `lib/saved-logins.ts`), never anything from its
credentials or its identity key (a Choozle one is an email). Screens:
`docs/screenshots/connect-saved-login-*`.

**Add a connection** (owners and admins) goes to `connections/new`: pick a platform, paste its
credentials into a form written to match its connector's `credentialsSchema` (`lib/connectors.ts`).
Every page of the flow has `ConnectHeader` (`components/connect-header.tsx`): "Step N of 3" after
the brand's connections link, and **Cancel** back to Connections; the page's `<title>` carries the
step too (`connectStepTitle` in `lib/connect-steps.ts`), so Next's route announcer reads it on
arriving. The steps are the platform list, `?provider=` or **Connect Google**, then the account
picker (or the sheet and file wizard). Where signing in is offered, `CredentialsForm` (`collapsed`)
puts the paste form and its help in a `details` "Paste credentials instead", closed until opened
or until a try fails; with no way to sign in it's shown open, with no disclosure. Platform rows show
`PlatformTile` (`components/list.tsx`): the platform's Simple Icons mark (`lib/platform-marks.ts`,
CC0-1.0, credited in the root `NOTICE`) in its own color on a white, bordered tile in both themes,
never recolored; CSV's neutral file icon; or, for a platform with no mark (Klaviyo, LinkedIn,
Choozle, Merchant Center) and the several-Google-products row, its label (`lib/platform-tiles.ts`):
its initials, except where they'd clash, as "Ads", "GA4", "GSC", "Sh" (Sheets), "Shop" and "G";
four characters drop a size to fit. The tile is always `aria-hidden`, the name beside it. The same
tile marks the Connections cards, Health and the Integrations rows. The account lists grow with the page on a phone and only scroll inside a box of their own
from `sm` up. Screens: `docs/screenshots/connect-platforms-*`, `oauth-google-*`, `connect-pick-*`.
The server action (`lib/connect.ts`) checks them with the connector's own schema, trades a Google
refresh token for an access token, gets the login's identity (`identityKey`, or a keyed fingerprint
from `Vault.fingerprint` for keys that name no one), lists accounts, and only then saves the login,
sealed (ADR 0010). Where the provider takes typed IDs (`typedId` in `lib/connectors.ts`) and the
login's identity is known, a list the platform refuses or leaves empty doesn't stop the login being
saved. The picker at `connections/new/<login id>` lists the accounts again from the stored
credentials as checkboxes (`components/account-picker.tsx`), with a search box from six accounts
(`lib/account-search.ts`: every word, any case, separators ignored); a hidden ticked account is
still sent. `connectAccounts` reads the credentials and lists once, then connects each ticked
account (two at a time) by `describeAccount` and `check`, saving each connection and linking the
login; one failing stops none. All connected: back to Connections with `?added=<ids>`
(`lib/added-connections.ts`; a sheet or CSV file the same). The list keeps its order (platform,
then name), so `components/added-connections.tsx` scrolls the first new card into view (no smooth
scroll under reduced motion), focuses its name, says what was connected in the toast and drops
the parameter, so a reload or Back forgets it. Each new card has a **New** badge and a spruce
outline (`.connection-added` in `app/globals.css`) that fades after a few seconds, or goes at once
under reduced motion. Screens: `docs/screenshots/connections-added-*`. Some failed: the page lists
each outcome, keeps the failed ones ticked, and links to Connections with `?added=` for the ones
that connected (`addedHref`). An account the brand already has is badged **Connected**: when this
login already serves it (`loginBrandConnections` in `@backcast/db`) its checkbox is disabled and
drawn ticked, and it isn't counted, ticked by **Tick all** or sent; when only other logins (or
none) do, it can still be ticked, to add this login to it. **Connect accounts** is disabled while
nothing is ticked, once the page runs in the browser (without JavaScript the action's own check
answers), with the reason beside it and named by its `aria-describedby`. Screens:
`docs/screenshots/connect-pick-partial-*`. **Type an account ID** (a `<details>`, open when
nothing is listed) skips the list, tidies the ID (`typedId.normalize`), and requires the
connector's `describeAccount` and `check` to pass. With no accounts, the page says why, from the
provider's `emptyHelp`. A provider with two ways to paste (`choice` on its fields) keeps the older
way behind a `<details>` named by `olderChoice`: Shopify asks for a Dev Dashboard app's **Client
ID** and **Client secret**, and keeps **Admin API access token** under **I have a token from an
older custom app**; whichever way is filled in is used, and the other's fields are ignored. A
pasted field the schema refuses is named before the platform is asked. Secret fields are password inputs that are never filled back in; platform errors
are logged and worded for people, never shown raw. The master key is read on first save, so a
server without `BACKCAST_MASTER_KEY` says so then.

When there's an app to sign in through (`lib/sign-in-apps.ts`: one of the workspace's apps from
**Apps**, a Google client, Meta, Shopify, TikTok, LinkedIn, Pinterest, Snapchat, Reddit, Criteo or AdRoll app, or for Google the server's own client,
`BACKCAST_GOOGLE_CLIENT_ID` and `_SECRET`, offered last), the form offers **Sign in with** that
platform first (`lib/oauth.ts`), with a **Google client** or **App** picker when there's more than
one. Google Ads needs no developer token: Google retired them on 2026-09-09, and access belongs to
the client's Cloud project, at its access level (migration 0069 deleted the developer tokens added
before). The **Add a Google client** dialog says which levels read real accounts and links Google's
access levels page (`helpLink` in `lib/platform-app-forms.ts`).
`GET /api/connect/start/<provider>?app=<id>` checks the role and that the app is this workspace's, signs a `state` (HMAC under a
key derived from `BACKCAST_AUTH_SECRET`) binding the user, session, workspace, brand and app with a ten
minute expiry and a nonce, sets the nonce in an HttpOnly cookie scoped to the callbacks, and sends
the person to the platform with the narrowest scopes it offers (read-only, except Google Ads'
`adwords`, as Ads has no read-only scope). `GET /api/connect/callback/<google|meta|shopify>`
needs that same session and cookie, uses the nonce once, opens the app the state names (a removed
app fails the sign-in), checks Shopify's HMAC, trades the code,
and hands the credentials to the same `addLogin` as a paste; then the account picker. Google asks with
`include_granted_scopes=true`, and the callback reads back the `scope` Google granted: a product
whose scope was unticked on Google's screen adds nothing (`?oauth=scope`), and the rest is kept on
the login (`granted_scopes`, migration 0080). Failures come back as a fixed word in `?oauth=`,
never platform text. Screens: `docs/screenshots/oauth-google-scope-unticked-*`.

**Connect Google** (`connections/new/google`, linked first in the platform list as **Google,
several products** and from each Google product's page with that product ticked) is a GET form of
checkboxes, one per Google product (`GOOGLE_PRODUCTS` in `lib/oauth.ts`), marking those the
workspace has a working login for, with the Google client picker. `GET
/api/connect/start/google?product=…` signs one state naming the products (`products`) and asks
Google for the union of their scopes (`googleScopes`); none ticked, or one that isn't Google's,
comes back with `?oauth=none`. The callback trades the code once and calls `addLogin` per product
Google granted (one login per provider, ADR 0010), then goes to `connections/new/google/accounts`
with each `login` and each skipped product as `skip=<product>:<reason>`. That page lists each
login's accounts fresh (`loginDiscovery`, `pickableAccounts` in `lib/pickable-accounts.ts`, which
the single picker uses too) as one form of groups, a product each
(`components/google-accounts-picker.tsx`), each box `<login>:<account>`, with one search box from
six accounts. `connectGoogleAccountsAction` connects each login's ticked accounts with
`connectAccounts`: back to Connections when all connect, otherwise it lists each outcome by
product and keeps the failed ones ticked. Skipped products (`skippedProduct` in
`lib/oauth-copy.ts`, with **Sign in again for** it), Sheets (a tab at a time, from its wizard) and
products that list nothing or fail are notices with a link onward.
`e2e/connect-google.spec.ts` stands in for Google's consent screen by answering the start route's
redirect itself, granting YouTube and Sheets but not GA4: `docs/screenshots/connect-google-*`.

**Google Sheets** (`source: "table"` in `lib/connectors.ts`) signs in or pastes like GA4, with the
`spreadsheets.readonly` scope, but its login lists no accounts: `addLogin` skips discovery, and
`connections/new/<login id>` shows the sheet wizard (`components/sheet-wizard.tsx`) instead of the
picker. Step one is a server-action form: the link (`parseSpreadsheetId`), and after a first read a
tab select. `readSheet` (`lib/sheet-source.ts`) reads the tab's header and 50 rows with the login
through `previewSheet` in the Sheets connector, and `previewTable` (`lib/table-preview.ts`) reads
each cell with the CSV connector's own parsers, so a sample counted as a date is one the sync reads
as a date. Step two shows each column with three sample values: a **Date column** select (samples
shown as the dates they read as), then **Skip / Text / Number** as a radio group per column, with
the suggested mapping preset. `checkMapping` (`lib/table-mapping.ts`, pure, run as the mapping
changes and again on the server) blocks a missing date column, one with no readable dates, no
number column, too many columns or a column that can't be read (no header, a repeated one), and
warns about rows with no date and non-numbers in a number column. **Connect sheet** posts every
column's header with its role; `connectSheet` reads the tab again, refuses if the headers changed,
checks the mapping, and saves through `connectSource` in `lib/connect.ts`: the connection is the
tab (`<spreadsheet id>!<tab>`, so tabs are separate and reconnecting one remaps it), named after the
spreadsheet (and tab, when there's more than one), with the range and columns as its config. Each
number column loads into `wh.custom_daily` as a `custom.` metric (ADR 0015). The connection's
card (`CUSTOM_DATA_PROVIDERS`) has a **Feeds** section listing each custom metric it has loaded
rows for (`customMetricSources` in `@backcast/semantic`, grouped by `feedsByConnection` in
`lib/custom-metrics.ts`): the key in mono, the column's header, and, when other connections in
reports feed the same key, "Summed with …" and a prompt to check they count in the same currency
or unit. Before a first sync it says each number column becomes one; it also says dashboards
can't show them yet. Headers and connection names are sheet data, rendered as text. A query that
sums a custom metric over more than one connection gets a `custom_metric_mixed_sources` warning,
which `warningNotices` words like the others. Screens: `sheet-link-*`, `sheet-mapping-*`,
`custom-feeds-*`.

**CSV file** (`source: "table"` too) pastes an optional Authorization header with the origin
it's bound to (`fileOrigin`; each `requiredWith` the other), fingerprinted as the login and named by `loginLabel` ("CSV files on
<host>", or "Public CSV files": every public file shares one login). The connector sends the
header to that origin only, and a 401 without a header is the file's AccessDeniedError, never the
shared login's. The same wizard asks for a file link instead: `readCsv` (`lib/csv-source.ts`)
refuses a link `refuseUrl` refuses, reads the file (every read, and the worker's syncs, through the connector's guarded dispatcher, which checks the address each connection goes to)
through `previewCsv` in the CSV connector, whose `guessFormat` reads the date order and decimal
mark from the cells (falling back on the delimiter), and `connectCsv` saves those in the config
with the columns. `readId` is the sheet's only. The
connection is the URL (hashed past 200 characters), named after the file. The wizard's words come
from the provider; the actions branch on it through `SourceRead` (`lib/table-mapping.ts`).

**HTTP request** (`source: "request"`, ADR 0027) has forms of its own. `HttpLoginForm`
(`components/http-login-form.tsx`) asks how the API signs in (a preset select: none, bearer,
Basic, API key, OAuth2 client credentials, or any named secrets) and its origin; secrets are
password fields never filled back in, and `readHttpLogin` (`lib/http-source.ts`) builds the
credentials. `HttpWizard` (`components/http-wizard.tsx`) builds the request in sections
(Request, Dates, Pages and records), each pair list with its own labeled inputs and Remove
buttons, starting from the preset's header (`presetEntries`); the browser learns only the
secrets' names. **Test request** runs `testHttp` on the server (20 a minute per workspace) and
shows the status, size, records found, next page and the first 20 records; the mapping step reuses
`checkMapping` and `suggestedMapping` over `fieldPreview`, with a label input per mapped field,
and **Show the rows this makes** tests again with the mapping. Values from the response render as
text. Screens: `http-login-*`, `http-request-*`, `http-mapping-*`, `http-connected-*`, from
`e2e/http.spec.ts` against the stand-in JSON API in `lib/e2e-google.ts`.

The sheet spec runs the wizard end to end against a stand-in for Google's token, userinfo and
Sheets endpoints (`lib/e2e-google.ts`), on only with `BACKCAST_E2E_FAKE_GOOGLE=on` outside
production (the Playwright config sets it on the `next dev` it starts). Each project links its own
spreadsheet id and deletes its connection and login (`deleteFixtureSheets`).

The e2e spec makes the e2e user an admin of the demo workspace and adds two CSV fixture connections
to change (`e2e/fixtures.ts`; CSV feeds no metric, so the Overview specs never see them), so it
needs `DATABASE_URL`: CI sets it, and local runs read `apps/web/.env.local`.

The account-picker spec runs against `e2e/fake-meta.mjs`, a stand-in for Meta's Graph API that
Playwright's dev server loads with `NODE_OPTIONS=--import`, and the TikTok spec against
`e2e/fake-tiktok.mjs`, the same for TikTok's Business API, and the LinkedIn spec against
`e2e/fake-linkedin.mjs`, for LinkedIn's token endpoint and Marketing API, and the Choozle spec
against `e2e/fake-choozle.mjs`, for Choozle's sign-in and Reporting API, all loaded the same way.
Each answers only
its own two fake logins (one reaching invented ad accounts, one reaching none) and passes every other request to the
real `fetch`; the Choozle stand-in checks each sign-in's HMAC signature and timestamp as Choozle
does, so a wrong key is refused. Against an app you started yourself, start it with the same `NODE_OPTIONS`. Each
project ticks its own accounts and removes those connections after each test. Screens:
`docs/screenshots/connect-pick-*`, `docs/screenshots/connect-tiktok-*`,
`docs/screenshots/connect-linkedin-*` and `docs/screenshots/connect-choozle-*`.

The YouTube spec runs against `e2e/fake-youtube.mjs`, loaded the same way. It stands in for the
YouTube Data and Analytics APIs. Each project's refresh token owns one invented channel, since a
YouTube grant is one channel. Each project connects its own channel and removes it afterward.
Screens: `docs/screenshots/youtube-pick-*`.

**Choozle** pastes an API profile's email (a plain input) and secret key (a password input), with
no sign-in to offer: Choozle has no OAuth. The login is keyed by the email (`identityKey`, lower
case) and named "Choozle (<email>)" (`loginLabel`), as one profile usually reaches many accounts;
like any login that reaches exactly one account, it takes that account's name instead.
A refused key is the generic "Choozle refused these credentials" error, with the key field
cleared; a profile that reaches no account is refused at paste, as it has no typed ID.

## Health

`/w/<slug>/health`, under "Health" in the workspace's menu, lists every connection across the
workspace's brands (`listWorkspaceConnections` in `@backcast/db`, inside `inWorkspace`), by brand,
platform and name. Each row shows the account's name, platform and brand (a link to the brand),
its state word, **Last synced** (the oldest stream's last clean sync, so it never claims more than
every stream), **Complete through** (the oldest complete day among streams that have one) and the
last error, as on Connections. Times are in each brand's reporting zone, with the zone named,
since one page mixes brands.

`?show=failing` and `?show=login` filter to connections whose state is **Failing** or **Needs a
login** (`connectionKind`, the same rule as the state word); anything else shows all. The filter
is a row of links with counts, `aria-current` on the one showing, so a view is a URL and it works
without JavaScript. A filter with nothing in it says so in an empty state.

Each row's header cell holds only the connection's name and platform, and on phones the brand
link (a screen reader repeats it for every cell); the state cell holds the state word, the last
error and the login note, and below the large breakpoint, where those columns are hidden, the last
sync and complete day in one labeled line. A row's **Actions** button
(`aria-expanded`, `components/health-actions.tsx`) opens its actions in a full-width row under it
(`<td colSpan>`), so they never widen the table on a phone. That row has no header of its own,
so its actions sit in a group named for the connection. The button needs JavaScript, so without
it a row's actions can't be reached on Health; every one of them is also on the brand's
Connections page, which works without it. Owners and admins get **Load new
data** (the same switch and server action as Connections, which revalidates both pages), **Sync
now** and **Backfill…** where the worker would sync it; everyone gets **Open connection**, to
`connections#connection-<id>` on the brand's page. Pages are 25 rows, linked by
`healthHref`, which keeps the filter and leaves out `page=1`. Signal's warehouse page showed
the platform's raw error text and ran syncs held open in the browser; here errors are fixed
sentences and syncs are queued jobs.

A held weekly check of a stream's records (ADR 0041, `components/live-id-hold.tsx`) sits in the
state cell, in a `bg-sunken` box: the check's sentence with the stream's records and the platform
named (`liveIdHoldMessage` in `lib/live-id-hold.ts`, text only), and for owners and admins within
its week, "Accept these deletions if that's right." and a secondary **Accept these deletions**
button, its accessible name naming the connection and stream. `e2e/live-id-hold.spec.ts` adds one
held HubSpot connection per project and removes it after: `docs/screenshots/health-live-id-hold-*`.

## Integrations

`/w/<slug>/settings/integrations`, the **Integrations** tab of Settings (`/settings/apps`, its name before, redirects there), is a table of platforms
(`components/apps-table.tsx`, rows from `appsRows` in `lib/app-rows.ts`): one row per kind of
app (Google, Meta, Shopify, TikTok, LinkedIn, Pinterest, Snapchat, Reddit, Criteo, AdRoll, Klaviyo, Microsoft), covering every connector that signs in
through it, and one per connector with no app (Amazon Ads, HubSpot, Choozle, CSV file), all by name. Each row
is a `PlatformTile` (its one connector's, or the app kind's when it covers several), the name, "For <connectors>" and a status badge (`appsRowStatus`: "N apps set
up" in success, "Server's client" for Google when only this server's own client is there, "No app
yet"; for a connector with no app and a pasted key, its workspace logins from `listLogins`: "No
login yet", "N logins", or "N need reconnecting" in warning when any is `reauth_required`; for CSV,
"File link per brand"; never "Not needed"), with a chevron. The name is an `<h2>` holding a button with
`aria-expanded` and `aria-controls`, described by the connectors and the status; its `::after`
covers the row, so a click anywhere opens it. Its panel is a `region` named by it: the platform's
apps and **Add a …**, or for a platform with no app, how it connects instead. Any number of rows
are open at once; all start closed, and `#<row id>` in the address opens one. The workspace's own
platform apps are listed in their panel, each app a row. Any number of each (`platform_apps`, migration 0022). Owners and
admins add, edit and remove them in modal dialogs, each confirmed by a toast; members see the
list. Editing renames an app or
replaces its secret (blank keeps it); the client ID can't change. The
server actions check the role on every call and validate with `lib/platform-app-forms.ts`.

- Each row shows the name and the public id (Meta's, TikTok's and Pinterest's app ID, Shopify's, LinkedIn's, Snapchat's, Reddit's, Criteo's and AdRoll's client ID). Secrets are sealed under
  `platform_app:<id>:secret`, read only by `openPlatformApp` on the server, and never rendered.
- A Shopify app's row shows its compliance webhooks URL,
  `/api/shopify/webhooks/<workspace>/<app>`, and each panel shows the redirect URL to allow.
- A Microsoft app's dialogs also take its Microsoft Advertising developer token, sealed with the
  client secret as one value (`lib/platform-app-forms.ts`). Editing replaces both together or
  neither.
- Adding the same Meta, Shopify, TikTok, LinkedIn, Pinterest, Snapchat, Reddit, Criteo or AdRoll app (same client ID) twice in a workspace is refused.
- Screens: `docs/screenshots/apps-table-*` (closed) and `apps-table-open-*` (HubSpot and Meta
  open).
- Each row names the connectors its apps serve, and its panel ends with "Ways to connect,
  recommended first, in the docs:" and a link per connector to its docs page's **Ways to connect**
  section (`connectorDocsUrl` in `lib/app-models.ts`). The page itself no longer lists the ways in.
  `lib/app-models.ts` is still the one place that knows how each connector gets access;
  `test/app-models.test.ts` checks that every docs page lists the same ways, in the same order.
- The **Add a Google client** dialog says a Google Ads project needs Explorer, Basic or Standard
  access and links Google's access levels page. Screens: `docs/screenshots/apps-google-client-dialog-*`.
- Removing opens a confirmation dialog, and focus goes back to the platform's row button.
- **Show when adding a connection.** Every panel ends with a switch per connector
  (`components/connector-visibility.tsx`), a `SwitchForm` like a connection's switches, with the
  connector's name as its label, posting to `setConnectorVisibility`, which checks the role. Members read **On** or **Off**. Its line
  (`visibilityNote` in `lib/app-rows.ts`) says plainly what hiding leaves: "Hiding it leaves its 1
  connection syncing and showing everywhere." before, "Its 1 connection keeps syncing…" after. A
  hidden connector is in `hidden_connectors` (migration 0081; no row means shown), its row's line
  names it "(hidden)" (`appsRowDetail`), and the **Add a connection** picker leaves it out and says
  "N platforms are hidden in this workspace. Show them again under Integrations." `?provider=` still opens
  it, so a store can be reconnected. Screens: `docs/screenshots/apps-connector-hidden-*` and
  `connect-platforms-hidden-*`. Logins made through the app keep their
  own copy of what they refresh with, so they keep syncing.
- **Logins** (ADR 0010, amended at build 4). Every panel but CSV's has a **Logins** section
  (`LoginsPanel`): the workspace's logins for its connectors from `listLogins`, each with its
  label, "Needs reconnecting" in warning when it isn't `ok`, "Serves N connections", and for
  owners and admins a **Map accounts** link to `/settings/integrations/logins/<id>`. Rows with no
  app and a pasted key (`pasteLoginProviders`: Choozle, HubSpot) add **Add a <name> login**, which
  opens `/settings/integrations/logins/new?provider=` with the same `CredentialsForm` as a brand's,
  posting to `addWorkspaceLoginAction` when it has no brand. A row with an app set up (or Google
  with the server's client) adds the same link for each connector but a sheet's; there the page
  leads with `OAuthSignIn` with no `brandId`, and the paste form waits behind "Paste credentials
  instead" (ADR 0010, amended at build 6; screens `integrations-sign-in-*`). The login's page, **Map <name>
  accounts**, lists `loginDiscovery`'s accounts (`components/account-mapper.tsx`): each a label
  with its ID and where it's connected (`connectedIn`), and a native select of brands
  (`brandChoices`) starting on "Don't map"; a brand that connects it with this login already is a
  disabled option, and one that connects it with another login says "adds this login".
  `mapAccountsAction` (`parseMapping`, at most 50) runs `connectAccounts` per brand and reports
  each account in a `status` list. Screens: `docs/screenshots/integrations-add-login-*`,
  `integrations-map-accounts-*`, `integrations-mapped-*` and `integrations-logins-*`.
  The page ends with **Remove login…** (`components/remove-login.tsx`, a `<details>` like a
  connection's Remove…): it lists the connections `providerConnections` says it's the only login
  of, says nothing is revoked at the platform, and posts to `removeWorkspaceLoginAction`
  (`removeLogin`), which goes back to the row. Screens: `integrations-remove-login-*`.

## Assistant

A launcher on every brand page (ADR 0024, amended), from the brand's layout
(`app/(app)/w/[slug]/b/[brandId]/layout.tsx`, `components/assistant-launcher.tsx`). It isn't in the
brand's menu. `/w/<slug>/b/<brand>/assistant` redirects to the brand's Overview with
`?assistant=new` (or `?assistant=<id>` from `?c=`), which opens the launcher and is then dropped
from the address. Screens: `docs/screenshots/assistant-*`.

- The launcher: a round spruce button fixed at the bottom right, the spark icon, with
  **Assistant** beside it from 640px; `aria-expanded`, hidden in print. Below 1024px it sits in a
  bar across the foot of the screen (`bg-sidebar`, a top border, 4rem tall, `z-30`), like the
  phone's top bar, so the page scrolls behind the bar rather than under a floating button; the
  report builder's sheet (`z-40`) covers both while it's open. From 1024px it floats in the corner
  (`lg:right-6 lg:bottom-6`). The layout leaves a 4rem spacer at the foot of the page so it never
  covers the last line, and while it's there `scroll-padding-bottom` (`app/globals.css`, keyed on
  `[data-assistant-launcher]`) keeps a control scrolled into view, as moving focus does, above it
  (WCAG 2.4.11). `e2e/shell.spec.ts` focuses every control on pages of the add-a-connection flow
  and the brand's long forms and checks none is under it: `docs/screenshots/assistant-launcher-*`.
- The panel is a `<dialog>` labeled "Assistant", with the brand's name under the heading. On a
  phone it's modal and fills the screen; from 640px it's non-modal, 400px wide and up to 640px
  tall, floating over the corner above the launcher, so the page stays usable: from
  1280px the page makes room and sits beside it, and below that a focused control scrolls to above
  it, so the panel never covers one (WCAG 2.4.11, `app/globals.css`; the builder's settings go under
  its canvas while it's open, up to 1536px). `e2e/shell.spec.ts` checks it at both. The phone's top bar has the same care: `scroll-padding-top`,
  so focus moving back up a page never lands under it. Escape inside it (unless it's
  meant for a dialog inside, such as the delete confirmation) and the close button hide it, and
  focus returns to the launcher. Opening it focuses the box.
- Hiding doesn't unmount it, and the layout stays mounted across the brand's pages, so an answer
  on its way still arrives and the open conversation stays open from page to page.
- Not set up: a heading and a line of help, with **Set it up** for owners and admins.
- The header has **Conversations** (`aria-pressed`), which swaps the chat for the person's own
  conversations as buttons (the open one has `aria-current`), and **New** once one is open. They
  load from `GET /api/assistant/conversations` when the panel first opens.
- The chat (`components/assistant-chat.tsx`) scrolls above the box, which stays at the foot. It
  posts to `/api/assistant` with the page's address (`page`), for the page's context, and reads
  JSON lines: a polite `role="status"` lists each tool as it starts ("Querying metrics"), then the
  answer arrives whole, already checked. Numbers are never shown unchecked.
- A question is a right-aligned sunken bubble. An answer is an `<article>` labeled "Answer,
  written by AI", headed "Written by AI · <model> · Draft"; a stop or failure is "From Backcast".
  A number that didn't check is a `<mark>` (warning tint, dotted underline, " (not checked)" for
  screen readers), with a line under the answer saying how many; out-of-date data says so too.
  By source (ADR 0042), a flag can carry a reason (`ChatFlag.reason`): a number
  that combines sources reads " (combines sources)" (`flagWords`), and the line says how many
  (`checkSummary`). `e2e/assistant-sources.spec.ts` has the stand-in model `e2e-sum` add Google
  Ads' and Meta Ads' spend and state the sum: `docs/screenshots/assistant-sources-*`.
- **N tool calls** is a `<details>`: each tool in words, then its name and input in code. Never
  the results.
- The box: a labeled textarea; Enter sends, Shift+Enter adds a line. A refusal (limits, not set
  up) shows a danger `Alert` and puts the question back in the box.
- The open conversation's title heads the chat, with **Delete**, which confirms in a dialog and
  starts a new conversation.

## AI

`/w/<slug>/settings/ai`, the **AI** tab of Settings (ADR 0024). One card, **Provider**, with a badge (Set up, Not set up)
and, once set up, a definition list: provider and model for everyone; base URL, whether a key is
saved ("Saved, encrypted"), the monthly token limit and when it last changed for owners and admins
only. Members read "Only owners and admins can set up or change AI."

- **Set up** (or **Change**) opens a dialog with the form: a provider select, then for
  OpenAI-compatible two preset buttons (Ollama, LM Studio) that fill the base URL; model; base
  URL; API key (password field, never filled); an optional monthly token limit. The key's help
  says a saved key is kept only while the provider and base URL stay the same, and updates as
  they're edited. `lib/ai-forms.ts` validates on the server and is shared with the form.
- **Test connection** submits the same form to `testAi`, which runs one tool-calling generation
  and shows the result in a polite live region: a success line with a check, or a warning
  `Alert` (failed, or answered without calling a tool). It saves nothing. **Save** closes the
  dialog with a toast.
- **Remove** confirms in a dialog, deletes the settings and the key, and moves focus to the card's
  heading.
- The footer line says whether the operator allows any addresses on this server's own network
  (`BACKCAST_AI_EGRESS_ALLOW`), without naming them; with none, it says to add one there. Saving or
  testing a base URL the server may not reach puts the same refusal on the base URL's field.
- Every action checks the role on every call and goes through `workspaceAction`, so a read-only
  workspace refuses saving, testing and removing with the host's message.

## API keys

`/w/<slug>/settings/api-keys`, the **API keys** tab of Settings, lists the workspace's query
API keys: name, what it can read ("All brands" or the brand's name), which targets it sees
("Shared only" or "Internal too"), when it was made, last used and revoked. Owners and
admins make and revoke keys; members see the list read-only. The server actions check the role on
every call, and validate their input with the Zod schemas in `lib/api-key-forms.ts`.

- A key for all brands offers target visibility, shared targets only by default. Picking "Internal too"
  shows a warning that the key returns internal targets and must never feed anything a brand
  sees (ADR 0011). A key for one brand offers no choice; the action refuses internal for one.
- **Make a key**, beside the Keys heading, opens a dialog with the form (`Modal` from
  `@backcast/ui`). The new key's token comes back only in the create action's answer. The same
  dialog then shows it once, as "Copy your key now", with **Copy key** and **Done**. The dialog
  is `locked` while the key is being made and while it shows, so only Done closes it: Escape, the
  back gesture or a click outside can't drop a token that is never shown again. It's never
  logged, and the page never renders it from the database, which keeps only a hash. Closing puts
  focus on the new key in the list, marked **New** until the page is left (client state only).
  The dialog needs JavaScript, unlike the inline form it replaced.
- Revoking opens a confirmation inside the key's card (a `<details>`, so it works without
  JavaScript) before the key stops.

A key made on the MCP tab is marked **MCP** in the list, and its card links the MCP tab instead
of offering **Revoke…**.

With two menu items where one's path is under the other's, the menu lights only the more specific
one (`activeHref` in `lib/nav.ts`).

## MCP

`/w/<slug>/settings/mcp`, the **MCP** tab of Settings: one card, **MCP server**, with an On or Off
badge. Off, it says `/mcp` turns away every key, and owners and admins get **Turn on**. On, a
definition list gives the server URL (`mcpServerUrl` in `lib/mcp-setup.ts`: `BACKCAST_BASE_URL` +
`/mcp`) and, for the MCP key, its id prefix, what it reads, targets, made and last used; then
**Make a new key** and **Turn off…**. A workspace that was on before the tab existed (migration 0082) and has no MCP key says any API key works, and offers **Make an MCP key**. Members see the
card read-only. The actions check the role on every call and go through `workspaceAction`.

- **Turn on** opens a `Modal` with the API key dialog's scope fields (`ScopeFields` in
  `components/api-key-form.tsx`). **Make a new key** opens one that confirms. Either then shows the
  key once, as "Copy your MCP key now", locked as the API key dialog is: a warning that it won't be
  shown again, the key and the server URL, and a section per client (Claude Code, Cursor, Claude
  Desktop) with its setup filled in (`mcpClientSetups`), each with its own **Copy**, then the docs
  link and **Done**. Closing puts focus on the card's heading.
- **Turn off…** confirms inside the card (a `<details>`, so it works without JavaScript).

`e2e/mcp-settings.create.spec.ts` covers it in a workspace of its own:
`docs/screenshots/mcp-off-*`, `mcp-key-dialog-*` and `mcp-on-*`.

## Browser checks

`pnpm --filter @backcast/web e2e` runs the Playwright specs in `apps/web/e2e`: axe (WCAG 2.1 and
2.2, A and AA) on each page at 375 px and 1280 px, light and dark. It uses the installed Google Chrome
(`E2E_CHANNEL` to change it) and starts `next dev` unless `E2E_BASE_URL` points at a running app.
Set `SCREENSHOT_DIR` to an absolute path to save full-page screenshots for the PR.
`docs/screenshots` holds the current set of every screen, named by screen, theme (where both are
shot) and width. To refresh it, empty the folder, make a fresh e2e database (below), and from the
repo root run `SCREENSHOT_DIR=$PWD/docs/screenshots pnpm --filter @backcast/web e2e`: some screens,
such as the empty workspace list, only appear on a fresh database.

Spec files run in parallel workers on one database, phone and desktop side by side. So everything a
spec makes is named for that spec and the project: a label such as "E2E offers desktop total ad
spend", a key prefix such as `e2eoffers_desktop_`, and fixed ids no other spec uses. Each spec
clears only its own prefix. Two specs sharing a label make a page's names ambiguous; sharing a
prefix or an id lets one spec delete another's data mid-test.

The app under test needs a database of its own, migrated and with the demo loaded: the setup step
signs up a test account as the first user (or signs it in on later runs), and the specs expect
sign-up to be closed after that. To make one:

```
createdb -h localhost -U backcast backcast_e2e
DATABASE_ADMIN_URL=postgres://backcast:…@localhost:5432/backcast_e2e \
  BACKCAST_APP_DB_PASSWORD=<app password> BACKCAST_SYSTEM_DB_PASSWORD=<system password> \
  pnpm --filter @backcast/db migrate up
DATABASE_URL=postgres://backcast_app:<app password>@localhost:5432/backcast_e2e \
  pnpm --filter @backcast/demo load
```

Then point `DATABASE_URL` and `DATABASE_SYSTEM_URL` in `apps/web/.env.local` at it. Role passwords
are cluster-wide: on a server shared with other databases, use the passwords its roles already have.

The specs read the demo year, which ends on 2026-11-30, so the app's "today" is pinned to
2026-12-15 while they run: `BACKCAST_E2E_NOW`, read by `lib/clock.ts` and ignored by production
builds. Playwright sets it on the server it starts. If you point `E2E_BASE_URL` at your own server,
start that with `BACKCAST_E2E_NOW=2026-12-15T17:00:00Z`.

The docs site (apps/docs) shows screenshots of its own, apart from `docs/screenshots`:
`apps/docs/public/screenshots/<name>-<desktop|phone>-<light|dark>.png`, named in
`e2e/docs-shots.ts`. `e2e/docs-screenshots.spec.ts` takes them from the demo workspace, the first
screenful of each page at 1280 x 800 and 375 x 812, in the browser's light and dark settings, and
writes each as a palette PNG. It runs only with its own config, never in the PR browser checks:
`pnpm --filter @backcast/web e2e:docs` (`playwright.docs.config.ts`), with the same database setup
as above. A prepare step adds what the pictures show beyond the demo (an engagement with targets, a
published Monthly report, sync times pinned to the morning of the pinned "today"), the assistant's
picture sets the AI settings to a stand-in model (`local-model` in `e2e/fake-openai.ts`), and a
teardown takes out the engagement, the report, the AI settings and the assistant's conversations
(the sync times stay pinned until the demo is loaded again). Take them on a freshly loaded demo
database, as CI does: on one the other specs have used, their fixtures show in the pictures. A run
stopped before its teardown leaves the docs engagement's targets on the Overview; run it again, or
call `removeDocsFixtures`, to clear them. To add a screen, add its name to `DOCS_SHOTS`
and a test that opens it; `test/docs-shots.test.ts` fails until the folder holds exactly the files
the list names. The Docs screenshots workflow
(`.github/workflows/docs-screenshots.yml`) takes them again after each release, weekly and by hand,
on a fresh database; `e2e/docs-shots-diff.ts` puts back every picture in which no more than 25
pixels changed by more than a shade, fewer than a digit of text, and when any is left changed the
workflow opens or updates a "docs: refresh screenshots" PR from `bot/docs-screenshots` (no
changeset: CI skips that check for it, as for the roadmap PR). The job that runs the app has only
read access; a second job, with no install, pushes the branch and opens the PR. An MDX page shows one with `<Screenshot name="overview" alt="…" />`
(`apps/docs/components/screenshot.tsx`): the light or dark shot to match the reader's theme, the
phone shot below 640 px. The alt text says what the picture shows; `apps/docs/test/screenshot.test.ts`
checks each use has it and that its four files exist.

CI runs the same steps in parallel parts, each against a Postgres service of its own with
test-only passwords and secrets set in the workflow, on Playwright's bundled Chromium
(`E2E_CHANNEL=chromium`): the phone and desktop projects split in eight shards (`--shard=1/8` and
so on, each running the setup step first), and one part for the create and update specs and the
email verification pass. That part sets `E2E_SPLIT=on`, so the create specs start straight after
setup instead of waiting on phone and desktop. The "Browser checks (Playwright)" check passes only
when every part did. When a test fails, its part uploads the traces and screenshots as a
`playwright-results-<part>` artifact; open a trace with `pnpm --filter @backcast/web exec
playwright show-trace <file>`.

## Settings

**Settings** in the workspace's menu holds the workspace's own pages, as tabs in this order:
Members, Integrations, API keys, MCP, AI and Notifications, then Workspace for owners only (`settingsNav` in `lib/workspace-nav.ts`, drawn by
`components/settings-tabs.tsx` from `settings/layout.tsx`). The tabs are links, styled as a
report's tabs, with `aria-current="page"` on the page open; on a phone the row scrolls sideways on
its own rather than wrap, so the page never does. `/w/<slug>/settings` opens Members. Each page
keeps its address from when it had its own menu item, and its own checks on who may see and
change what. `e2e/settings.spec.ts` covers it: `docs/screenshots/settings-*`.

## Deleting a workspace

`/w/<slug>/settings/workspace`, the **Workspace** tab of Settings, owners only (anyone else gets a
404, and no tab). It shows the workspace's name and address, and a **Danger zone** (a `section`
named by its heading, with a danger border) whose **Delete workspace…** opens a `Modal`
(`components/delete-workspace.tsx`). The dialog says what goes, with the number of brands and
people, and that anyone in no other workspace loses their account. An owner who signed in over 15
minutes ago (`signedInRecently` in `lib/workspace-deletion.ts`, from the Better Auth session's
`createdAt`) sees **Sign in again** instead, which signs that session out and returns to this page
after sign-in; the same check runs again in the action. Otherwise they type the workspace's address,
and **Delete workspace** stays off until it matches (`confirmsSlug`, any case). The action
(`scheduleDeletionAction`) schedules the deletion 7 days out (ADR 0039), ends any running session
as a member, and returns to the page.

While a deletion is scheduled (`MemberWorkspace.deleteAfter`) the workspace's layout shows
`components/deletion-scheduled.tsx` in place of every page: when it goes and whether an owner or
the host asked, with **Cancel deletion** for owners and **Leave…** for everyone else. Every
`workspaceAction` refuses with the same words unless it passes `allowLocked` (canceling, leaving);
`readOnly` refuses the connect routes; the assistant and a report's CSV answer as if the workspace
weren't there; and no session as a member starts. `e2e/workspace-deletion.create.spec.ts` covers
it: `docs/screenshots/workspace-danger-zone-*`, `workspace-delete-dialog-*`,
`workspace-delete-sign-in-again-*` and `workspace-deletion-scheduled-*`.

## Members

`/w/<slug>/settings/members`, the **Members** tab of Settings. Owners and admins select **Invite someone** beside the People heading, which opens a dialog for the email and role (member or admin; owners are made by changing a role). The same dialog then shows the link once, with **Copy link** and **Done**, locked as the API key dialog is; Done puts focus on the invitation under **Waiting to join**, marked **New**. Members are listed owners first, each with **Change role** (owners only) and **Remove…** or **Leave…** (owners anyone, admins members, anyone themselves; never the only owner). Open invitations are under **Waiting to join** with **Revoke**. Owners and admins (`canSeeActivity`) also see each person's last active time under their name (`activeAgo` in `lib/members.ts`: "Active 3 days ago", "Active in the last hour", "Not active yet"), a `<time>` with the exact UTC time as its title; their own card reads "Active in the last hour" when it's their own session. `memberships.last_active_at` (migration 0060) is written by `withMember` when `inWorkspace` or the assistant passes `active` (the person's own Better Auth session, `SignedInUser.own`), at most once an hour per person and workspace, in the background (`packages/db/src/activity.ts`). API keys, share links and anyone acting as the member never write it. Screens: `docs/screenshots/members-*`, with last active times `members-activity-*`.

## Notifications

`/w/<slug>/settings/notifications`, the **Notifications** tab of Settings: the signed-in person's own **Email me about connections** switch for this workspace (`memberships.connection_alerts`, migration 0030), a `SwitchForm` like the connection switches. The `setAlerts` action changes only the caller's own membership. Members are told alerts go to owners and admins and get no switch. Without email set up, the card says alerts go to the server log. Screens: `docs/screenshots/notifications-*`.

## Connection alerts

`connectionDown` in `@backcast/db` decides whether a connection is down: a login needs signing in again, or a stream failed `FAILING_AFTER` (two) syncs in a row. Paused connections and ones with no login at all (the demo's) are never down; waiting for quota isn't down. The banner (`components/connections-down.tsx`, from `downConnections` in `lib/connections.ts`) uses the same test, so it and the emails agree: on the brand Overview and Connections pages, a `role="status"` alert names each down connection, says what's wrong, and links to its card (`#connection-<id>`). Danger tone when one is failing, warning when every one needs a sign-in. Screens: `docs/screenshots/connections-down-overview-*`.

The worker checks a connection after each sync, and a 15-minute sweep (`connection_alert.sweep`, system role) checks every connection with an open episode or an unsent "recovered" email, longest unchecked first, plus any connection whose every login needs signing in again and that has no open episode (the dispatcher never syncs those, as when a login another connection shares dies). `checkConnectionAlert` opens an episode in `connection_alerts` (one open per connection), closes it as `recovered`, or as `stopped` when paused or left with no login, and returns the emails due. The worker queues one `connection_alert.email` job per recipient (owners and admins with alerts on; ids only, ADR 0008), then `markConnectionAlertSent` marks the episode, so a crash in between only queues them again. The job, in one transaction, re-reads the recipient, records the email in `connection_alert_emails` (`recordAlertEmail`; already there means already sent), builds a plain-text email (`connectionAlertEmail` in `apps/worker/src/connection-alerts.ts`) with names clipped to one link-free line and no error text, and sends it. A send the SMTP server surely refused rolls back and retries; any other failure keeps the record, so it isn't sent again. A "down" job waits (retries) until its episode is marked, and skips if the episode closed first, since no "recovered" would follow. Without email set up, the worker marks the episode and logs the alert instead.

## Invitation

`/invite/<token>`, outside sign-in (proxy.ts lets it through) and sent with no referrer. Signed out: **Create your account** (sign-up with the address filled in, returning here) or **Sign in**. Signed in as the invited address: **Join <workspace>**. Signed in as someone else: says whose it is and offers **Sign out**. Expired, used or revoked links say so.

## Sign in with Google or Microsoft

On sign-in, on sign-up when it returns to an invitation, and on a signed-out invitation: **Continue with Google** and **Continue with Microsoft**, each when its app is set, above an "or with a password" divider. Each is a form posting to the `signInWith` server action, so it works without JavaScript; Better Auth sends the person to the provider and back to `next`. A refusal comes back to sign-in with `?error=`, shown in `#social-error` (`socialErrorMessage`). A sign-in that has to prove its address first goes to `/sign-in/account` (see [Proving an address](#proving-an-address)).

## Email

The SMTP sender and its settings live in `@backcast/core/email`, shared with the worker, which sends connection alerts with it; `lib/email.ts` is the web app's server-only entry to it, and `lib/email-settings.ts` builds the invitation message, with no I/O. They read `BACKCAST_SMTP_URL` and `BACKCAST_EMAIL_FROM`. Invitations use it when it's set: the button reads **Send invitation** and the panel says **Invitation emailed to …**, with the link still shown once. Browser tests run `e2e/mail-catcher.mjs`, a local SMTP server Playwright starts beside the app, which writes each message to `.e2e-mail/`; `lastMailTo(address)` in `e2e/support.ts` reads the newest one.

- **Social posts** (ADR 0052, `app/(app)/w/[slug]/b/[brandId]/social`). One organic account at a
  time, controls in a plain GET form (two to a row on a phone). The activity timeline is
  `PostsTimeline` on `EChart`: the account metric in `--viz-1`, a `--surface` dot ringed in `--viz-2`
  on each day a post went out (`showAllSymbol`, so none is hidden), and a site or store series as a
  dashed `--viz-3` line on its own right axis, keyed by an HTML legend that says "(right axis, its
  own source)". A tap on a dot (`EChart`'s `onPointClick`) picks the day, as the row of day buttons
  under the chart does for keyboards (`aria-pressed`); the day's posts list in a polite live region.
  Top posts is an `ol` of the period's posts, ranked, the first 10 shown (`ShowFirst`) and the rest
  behind a **Show all N posts** button that moves focus to the 11th; a stacked row on a phone and a three-column grid from `sm`; each post's
  numbers are a `dl` in mono, "No value yet" for a post younger than the age. A post's category is
  a combobox (`input` with a `datalist`) and **Set**, with **Use the rules** once set by hand, each
  said in a toast. By
  category is a table in a focusable scrolling region. `e2e/social-posts.spec.ts` reads the demo's
  YouTube channel with a field of its own per project, and sets one post's category:
  `docs/screenshots/posts-{light,dark}-*`.

- **Timeline flags** (ADR 0053, `components/flags`). Every date-axis chart (a report or the
  Overview's line, area, bar and combo charts, and the Posts tab's timeline) has a marker row under
  its axis: `LineChart`, `ComboChart` and `EChart` take an `onLayout` callback that gives each
  category's x (`categoryPositions`), and `FlagRow` places a 24-pixel button there, a `--viz-N` dot
  per kind (notes `--viz-4`, campaign changes `--viz-2`, creative `--viz-3`, posts `--viz-5`,
  efforts `--viz-6`) with a count when several share it. Markers closer than 24 pixels join into
  one (`markersAt`), so every one can be tapped at 375 px. Each button is named "3 flags, Mar 12";
  tapping one lists its flags below in a region named for its days, each with its kind in words,
  so the color is never alone. **Flags shown** is a `details` with a checkbox per kind, kept per
  place (the Overview, ad views, the Posts tab, other reports) in `localStorage`; the defaults are
  ADR 0053's (`defaultGroups`). **Add a note** opens `NoteForm` under the chart, on a day the list
  names or the last day shown; none on a share link or in a read-only workspace. The **Notes** page
  (`/b/<id>/notes`, in the sidebar after Social posts) lists the brand's notes with **Edit** and a
  two-step **Delete**, and opens an assistant's note draft (`?draft=`) to accept or discard.
  `e2e/timeline-flags.spec.ts` adds a note from the Posts timeline, opens its marker, and edits
  and deletes it on Notes.
