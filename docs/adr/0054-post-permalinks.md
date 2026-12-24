# 0054. Post permalinks

- Status: Accepted (2026-12-24)
- Amends: [0022](0022-organic-local-merchant-crm-seo-facts.md) (a new `wh.social_posts` column,
  `permalink`), [0052](0052-organic-post-performance-and-categories.md) (Amended at build, item 14:
  links to posts).
- Date: 2026-12-20

## Context

The Posts tab (ADR 0052) links each post to where it lives on its platform, so whoever reads a
post's numbers can open it. `postUrl` in `apps/web/lib/social-posts.ts` builds the link from the
post's id: Facebook's `<page>_<post>` id makes `facebook.com/<id>`, and YouTube's video id makes
`youtube.com/watch?v=<id>`. ADR 0052's build left Instagram out (Amended at build, item 14):

> Instagram has none: a link needs the media's permalink or shortcode, which `wh.social_posts`
> doesn't hold (a column the ADR didn't name).

An Instagram media id (`17895695668004550`) isn't the shortcode in the post's address
(`instagram.com/p/<shortcode>/`), and nothing turns one into the other. The Graph API gives the
address itself: the media object's `permalink` field. The Instagram connector already reads each
media object (`id,caption,timestamp,media_type,media_product_type`) and would only need to ask for
one more field.

Organic TikTok (ADR 0050) has the same gap: its video ids don't make a link a person can open
without the account's handle. The post list the connector already reads (`/business/video/list/`,
asking for `item_id`, `create_time`, `caption`, `media_type` and `video_duration`) documents a
`share_url` field per video. LinkedIn's post URNs do make a link
(`linkedin.com/feed/update/<urn>`), so LinkedIn needs no column.

`wh.social_posts` is a warehouse schema, a shared contract, so the column needs this ADR.

## Decision

1. **`wh.social_posts` gains `permalink`**: nullable `text`, checked to start with `https://` and
   to be at most 2,048 characters. It holds the address the platform itself gives for the post,
   never one Backcast builds. A post whose platform gives none, or that landed before this
   column, has null.
2. **Who fills it**: Instagram, from the media's `permalink` field, and organic TikTok, from the
   video's `share_url` where the API gives it. Facebook, YouTube and LinkedIn keep building their
   links from the id, so they write null. A connector re-reads its posts over its restatement
   window, so recent posts get the column on their next sync, and older ones stay null until they
   change.
3. **Links**: `postUrl` keeps building from the id where it can. Otherwise it uses the stored
   permalink, but only when its host is that platform's own (`www.instagram.com` or
   `instagram.com` for Instagram, `www.tiktok.com` or `tiktok.com` for TikTok). Any other address
   shows no link: the column is data from the platform, never trusted as markup or as a place to
   send someone. Links open with `rel="noopener noreferrer"`, as the existing ones do.
4. **Not a dimension**: the permalink isn't a query dimension or a field. `post.id` already names
   the post, and an address is no way to group or filter.

## Consequences

- Instagram posts on the Posts tab and in its top-posts list get a link, as Facebook's and
  YouTube's do, and TikTok's do where its API gives one.
- One nullable column, filled by two mappings. Migration up and down tests, and the mappings'
  tests, cover it.
- A platform that changes its address format needs no change here, since Backcast stores the
  address as given. A platform moving to another host would show no link until the allowlist in
  item 3 learns the new host.

## Open questions

Settled when accepted: the maintainer took every recommended answer below on December 24, 2026.
The build PRs make the checks these answers call for.

1. **Host allowlist or no link check?** Recommended: the allowlist in item 3, so a stored address
   can only ever send someone to the platform the post is from.
2. **TikTok now or later?** Recommended: now, in the same build, since organic TikTok is already in
   beta and asking for `share_url` is one more field on a list it already reads. Organic TikTok
   hasn't been checked against a real account yet, so if the field turns out missing or needing
   another permission, TikTok writes null and the build notes say so.

## Amended at build

1. **The column** is migration 0117 (`0117_social_post_permalinks`): `permalink text`, checked
   `permalink like 'https://%' and length(permalink) <= 2048`. Posts already stored get null. Its
   down drops the column and what it holds. The Posts tab's post listing (`listSocialPosts`)
   returns it.
2. **Instagram** asks `/media` for `permalink` beside the fields it read. That listing feeds both
   `account_daily` and `post_snapshots`, but only `account_daily`'s mapping lands it: the shared
   snapshot mapping (ADR 0052) is left as it was. Meta leaves the field out of media flagged for
   copyright, which lands null.
3. **TikTok** asks `/business/video/list/` for `share_url`. TikTok re-lists every post once a week
   (ADR 0050), so posts listed before the build get theirs at the next whole listing, not over a
   restatement window. Like the rest of organic TikTok, this is built from TikTok's reference with
   hand-built fixtures, not checked against a real account.
4. **Who checks what.** Each connector keeps the platform's value as given. The warehouse mappings
   store it only when it starts with `https://` and is at most 2,048 characters, else null, so an
   odd value never fails a load. A row that carries none, such as one landed before the build or
   a snapshot read, keeps the stored address, as every `wh` dimension column does (`coalesce` on
   upsert). So a permalink once stored isn't cleared if the platform later stops giving one.
5. **Links.** `postUrl(provider, id, permalink)` builds from the id first, as before. Otherwise it
   parses the permalink and links only an `https:` address with no user, password or port whose
   host is on decision 3's allowlist, returning the parsed address. The link's screen reader text
   now names the post's platform (Instagram, LinkedIn); it had said Facebook for anything but
   YouTube.
6. **TikTok on the Posts tab: not yet.** The Posts tab lists only post sources with post metrics
   (`POST_SOURCES`: Facebook Pages, Instagram, LinkedIn Pages, YouTube), and organic TikTok has
   none (ADR 0050). TikTok's permalinks are stored and `postUrl` links them, but no page shows a
   TikTok post until TikTok becomes a post source.
7. **Not a dimension** (decision 4): no semantic layer, API or MCP change.
