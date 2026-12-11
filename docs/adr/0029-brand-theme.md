# 0029. A brand's theme: logo, accent and chart colors

- Status: Proposed
- Extends: [0012](0012-brand-not-client.md): a brand is any business reported on, and the people
  it reports to should see it in its own colors. [0020](0020-share-links.md): the shared page's
  frame takes the brand's logo and colors; the white-label frame is still PRO.
- Date: 2026-12-11

## Context

Every Backcast page wears the Contour kit's colors: Spruce green for actions, navigation, focus and
the first chart series, on green-tinted Stone neutrals, light and dark (`packages/ui/src/styles.css`,
`docs/ui.md`). That's the product's own identity, and it is opinionated: a report for a brand whose
color is plum or navy reads as Backcast's, not the brand's. A team that reports on many brands also
has nothing on screen that tells one brand's pages from another's but the name in the heading.

The maintainer's earlier tool keeps, per client, a logo URL, a primary color, a secondary color
for charts, a chart palette and a "logo background". What it does well, and what this design keeps:

- one color the client is known by, used in reports and on the client's icon;
- a letter tile in the client's color when there's no logo, readable on both themes, with the
  client's color swapped for ink or cream where it wouldn't stand out from the page;
- a background behind the logo, for a white logo that would vanish on a white page.

Where it falls short, and what this design does instead:

- The logo is a URL on someone else's host: it breaks when they move it, leaks every reader's
  address to that host, and can change under a report already sent. Here the logo is uploaded and
  served by Backcast.
- Colors are whatever was typed, used as typed. A pale yellow primary made unreadable headings;
  nothing checked contrast. Here the accent is a seed: every color shown is derived from it and
  checked for contrast in both modes.
- Its chart palette was hand-picked per client, with no check that series could be told apart.
  Here the palette is derived from the accent and checked.
- Dark mode wasn't themed at all.

`packages/branding` exists for "theme tokens and branding" and has nothing in it yet. Charts
already read their colors from CSS variables on their own element (`--chart-line`,
`--chart-area`, `--chart-grid`, `--viz-1` to `--viz-6`), so a scoped override reaches them with no
change to the chart code.

The kit's own categorical colors fall short in one place this design shouldn't copy: Aspen
(`#c98a12`) and Lichen (`#7fa35b`) are under 3:1 against the light surface (2.95 and 2.88 on
white, 2.71 and 2.65 on the canvas), the WCAG 2.2 minimum for graphical objects (1.4.11).

## Decision

### What a brand sets

Each brand has an optional theme: an **accent color** and an optional **logo**. With neither, the
brand looks exactly as today: Contour's tokens, untouched.

- **Accent**: one of eight presets, or a custom color as six-digit hex. Stored as the hex, in
  `brands.accent_color` (null means Contour's default). The presets are seeds, not finished
  colors, picked to spread around the hue wheel away from the target's alpenglow and the status
  colors: Spruce (the default, `#1f4a3f`), Lagoon, Harbor, Indigo, Plum, Berry, Olive and Graphite.
  A custom color whose hue sits close to alpenglow, or is too gray to read as a color, is accepted
  with a notice that says why it may not work well; it's never refused.
- **Logo background**: as in the earlier tool, the color behind the logo in both modes, white
  unless set, for a logo drawn for a dark background (`brands.logo_background`).

Owners and admins set them under the brand's **Settings**, in a **Theme** card; members see them.

### Which tokens a brand overrides

A theme overrides the tokens that carry Spruce and the Stone neutrals' green tint, and nothing
else:

| Group    | Tokens                                                                                                                                                                                                  |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Accent   | `--brand`, `--action`, `--action-hover`, `--action-text`, `--nav-active`, `--nav-active-text`, `--focus`, `--secondary-hover`, `--secondary-hover-border`                                               |
| Notices  | `--info`, `--info-bg`, `--info-border` (`--info-text` is ink, from the neutrals)                                                                                                                        |
| Neutrals | `--canvas`, `--sidebar`, `--surface`, `--sunken`, `--border`, `--border-strong`, `--text`, `--text-2`, `--muted`, `--disabled`, `--ghost-hover`, `--info-text`, `--tip`, `--tip-text`, `--shadow-color` |
| Charts   | `--chart-line`, `--chart-area`, `--chart-grid`, `--viz-1` to `--viz-6`                                                                                                                                  |

It never overrides the target colors (`--target`, `--target-text`, `--hit`, `--hit-bg`) or the
status colors (`--success*`, `--warning*`, `--danger*`, `--tip-icon`). Alpenglow stays reserved for
targets and progress, and a status color means the same on every brand's pages.

The neutrals are re-tinted, not replaced: the same lightness steps as Stone, with the accent's
hue at the same low chroma Stone has. Without this a plum accent sits on green-gray pages, and in
dark mode on deep green surfaces, which looks worse than no theme. A Graphite accent gives near
gray neutrals.

### From one accent to a ramp, light and dark

The derivation lives in `packages/branding`, as plain functions with no dependencies, so the web
app, a server-rendered report and a PRO host all get the same colors from the same seed.

1. Convert the seed to OKLCH. Its hue becomes the theme's hue.
2. Take each Contour token the theme sets, keep its lightness, and turn it to the seed's hue.
   Accent tokens take the seed's colorfulness (Contour's chroma scaled by the seed's against
   Spruce's, capped so dark mode stays calm); neutrals keep Stone's low chroma, less for a grayer
   seed, never more. Chroma is clipped into sRGB with hue and lightness held.
3. In light mode the brand's own color is the button, link and active-nav color, darkened only as
   far as contrast needs; hover is that color moved by Contour's own hover step. In dark mode the
   button is Contour's dark action re-hued, and the active nav item is the light button color,
   darkened until the light text on it reads. So the Spruce seed reproduces Contour's tokens
   within a hair (a test holds them under ΔE 0.03).
4. Check, and nudge lightness until each pair passes, in both modes:
   - `--action-text` on `--action`, and `--nav-active-text` on `--nav-active`: 4.5:1 (WCAG AA for
     text). The text is white or ink, whichever reads better.
   - `--action` as link text on `--surface` and on `--canvas`: 4.5:1.
   - `--focus` and `--chart-line` on `--surface` and `--canvas`: 3:1 (non-text, 1.4.11).
   - `--text`, `--text-2` and `--muted` on `--surface`, `--canvas` and `--sunken`: 4.5:1.

   Nudging moves lightness only, toward darker in light mode and lighter in dark mode; hue stays.
   A seed far too light for light mode (a pale yellow) still gives a dark enough button; it just
   looks darker than the swatch. The settings card shows the result, not the seed.

The result is two flat maps of token to hex, `light` and `dark`, plus the chart palette.

### Chart colors

- `--chart-line` and `--viz-1` are the accent's chart step: 500 in light, 300 in dark, nudged to
  3:1 on the surface and canvas. `--chart-area` is the same color at 10% (light) or 12% (dark).
  `--chart-grid` is the neutral border.
- `--viz-2` to `--viz-6` are chosen, one at a time, from a pool of candidates: every 15° of hue
  at two chromas and three lightnesses per mode, plus grays, each with a light and a dark version
  set to 3:1 on the surface and canvas. Hues within 25° of alpenglow are left out, so a series
  never passes for a target. Each pick is the candidate that looks most unlike every series
  already chosen (the accent's first), in both modes, with normal vision, deuteranopia and
  protanopia simulated, with a small weight for being a different hue, so the palette reads as
  different colors and not shades of one. The order is the order of picking, so a chart with
  three series gets the three most distinct.
- Every pair of series is at least 0.06 apart in OKLab (ΔE) with normal vision, deuteranopia and
  protanopia, in both modes, and every series is 3:1 on the page. Contour's own six colors
  don't meet this (Glacier and Dusk are 0.01 apart with protanopia; Aspen and Lichen are under
  3:1 in light); the default theme keeps them, as the kit has them. Color is never the only key:
  charts keep their legend, labels and the table of the same numbers beside them.
- Targets are still a dashed ink line, and the current value's dot is still alpenglow.

Unit tests in `packages/branding` run every preset and a sweep of seeds (every 10° of hue at three
chromas and two lightnesses, plus black, white, mid gray, pale yellow, pure red and alpenglow) through the derivation and assert every
check above, so a change to the ramp can't quietly break contrast.

### Where the theme applies

The theme is a `<style>` element of generated custom properties, scoped as
`:root:not(.dark)` and `:root.dark` so it outranks Contour's defaults, rendered by one server
component, `BrandTheme`. Values are hex strings the derivation produced, never the stored text, so
nothing typed reaches the CSS.

- **The brand's pages**: a layout at `w/[slug]/b/[brandId]` renders `BrandTheme`, so every page
  of the brand, the sidebar and the phone menu included, wears it while it's open, and loses it
  on navigating to the workspace's own pages, which stay Contour. The brand's logo replaces the
  name-only heading in the brand section of the menu and sits beside the page header's eyebrow.
- **Reports**, saved and monthly: they're brand pages, so they follow.
- **Shared pages** (ADR 0020): `SharedFrame` renders `BrandTheme` and shows the logo in its header.
  "Powered by Backcast" stays.
- **Print and PDF**: printing already switches to light; the light theme prints, with
  `print-color-adjust: exact` where colors carry meaning, as today. The logo prints in the page
  header.
- **Workspace pages** (Brands, Health, Members and the rest) and sign-in stay Contour. The brands
  list shows each brand's logo, or a letter tile in its accent, as its icon.

Without a logo, a brand's icon is a letter tile in its accent, light and dark checked as above.

### The logo: storage and serving

- **Types**: PNG, JPEG and WebP, checked by the file's leading bytes, not its name or the browser's
  claim. **SVG is refused** in this version: an SVG is a document that can carry script and
  external references, and sanitizing it safely is its own project. The settings card says to
  export a PNG.
- **Size**: at most 512 KB, and between 32 and 4096 pixels on each side, read from the image
  header. A wider logo is shown scaled down by the browser; nothing is re-encoded.
- **Where it lives**: in Postgres, in a new table `brand_logos` (`workspace_id`, `brand_id`,
  `content_type`, `bytes` as `bytea`, `sha256`, `width`, `height`, `created_at`), one row per brand,
  under RLS like every table (`workspace_isolation` plus `system_all` for the system role, ADR
  0018). Its key references the brand `on delete cascade`, so deleting a brand, or its workspace,
  deletes its logo; an archived brand's logo isn't served, since both routes read the brand
  through `getBrand`, which skips archived brands. This is the first file Backcast stores. In the
  database it's covered by the backup service and by tenant isolation, with no new service,
  volume or credential for self-hosters. The backup and data retention docs say that logos are
  in the database, in the backup, and not touched by warehouse retention. A logo is small and one per brand,
  so the size cost is a few megabytes for a large workspace. If Backcast later stores bigger files
  (report PDFs, uploads), an object-storage ADR can move logos with them.
- **Serving**: `GET /w/[slug]/b/[brandId]/logo/[sha256]` for signed-in members, read under RLS; and
  `GET /r/[token]/logo` for a share link's page, which checks the token the way the page does
  (unknown, revoked or expired gets the same 404) but doesn't count a view. Responses send the
  stored type, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none';
sandbox` and `Content-Disposition: inline`. The member route's URL carries the hash, so it's
  cached `private, max-age=31536000, immutable`, and a new logo is a new URL; the share route is
  `private, no-cache` with the hash as its ETag, so a revoked link stops serving it.
- Uploading is a server action wrapped in `workspaceAction`, so a read-only workspace refuses it.
  Removing the logo deletes the row.

### The PRO boundary

All of the above is core: one brand's logo and colors, applied to that brand's pages, its reports
and its share links.

PRO (`backcast-cloud`), through `packages/plugin-api` only, never here:

- the white-label portal: the agency's own logo and colors on the workspace frame, sign-in and
  shared pages, and removing "Powered by Backcast";
- custom domains;
- scheduled branded reports and their PDFs, and agency templates tied to branding.

The seam: `packages/branding` exports the derivation and the token list, so a host renders the
same colors from a brand's seed. `SharedFrame` stays the one component a white-label frame would
replace (ADR 0020). No plugin-api service is added now; PRO proposes its own when it builds the
portal.

### Shipped as a stack

1. This ADR.
2. `packages/branding`: the derivation and its contrast tests. No UI.
3. The accent: migration 0057 (`brands.accent_color`, `brands.logo_background` and the
   `brand_logos` table, so the stack needs one migration number), the Theme card in the brand's
   Settings, and `BrandTheme` on brand pages and shared pages.
4. The logo: upload and removal, the two routes, and the logo in the menu, page header, shared
   frame and brands list.

## Consequences

- A team can tell its brands apart at a glance, and a brand's report looks like the brand's.
- Contrast is a property of the derivation, tested once, instead of something every brand's
  settings can break.
- Contour stays the product's own look on workspace pages and for brands with no theme.
- The default theme still comes from `styles.css`, by hand; the derivation reproduces its tokens
  (all but the chart series) from Spruce, and a test holds the two within a small distance, so
  they don't drift apart unnoticed.
- Backcast stores files for the first time, in Postgres. Backups grow by the logos' size.
- Every brand page renders one more small `<style>` element; there is no client-side work.
  Deriving a theme takes a few milliseconds; themes are kept per accent in the process.

## Open questions

- **SVG**: refused for now. If agencies mostly hold SVG logos, a later change can accept SVG
  through a strict allow-list sanitizer, or rasterize it on upload.
- **Neutrals**: re-tinting the neutrals with the accent's hue is what makes dark mode look like the
  brand's; if it's too much, the fallback is to keep Stone and theme only the accent and charts.
