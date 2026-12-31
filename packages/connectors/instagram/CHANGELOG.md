# @backcast/connector-instagram

## 0.24.0

### Patch Changes

- @backcast/connector-facebook-pages@0.24.0
  - @backcast/connectors-sdk@0.24.0
  - @backcast/connector-meta-ads@0.24.0

## 0.23.0

### Patch Changes

- Updated dependencies [25c5278]
  - @backcast/connectors-sdk@0.23.0
  - @backcast/connector-facebook-pages@0.23.0
  - @backcast/connector-meta-ads@0.23.0

## 0.22.0

### Patch Changes

- Updated dependencies [cd005b4]
- Updated dependencies [3987cfc]
  - @backcast/connectors-sdk@0.22.0
  - @backcast/connector-facebook-pages@0.22.0
  - @backcast/connector-meta-ads@0.22.0

## 0.21.0

### Minor Changes

- 4dbf516: Instagram and organic TikTok read the address each platform gives for a post (ADR 0054): the media's
  `permalink` on Instagram and the video's `share_url` on TikTok, landed in `wh.social_posts.permalink`.
  Only an `https://` address of at most 2,048 characters is kept; anything else is stored as null. A
  row that carries none leaves a stored address alone.

  Upgrade: none. Recent posts get their permalink on the next sync (Instagram's 60-day re-read,
  TikTok's weekly whole listing); older ones stay null.

### Patch Changes

- @backcast/connector-facebook-pages@0.21.0
  - @backcast/connectors-sdk@0.21.0
  - @backcast/connector-meta-ads@0.21.0

## 0.20.0

### Patch Changes

- Updated dependencies [c2efebf]
  - @backcast/connectors-sdk@0.20.0
  - @backcast/connector-facebook-pages@0.20.0
  - @backcast/connector-meta-ads@0.20.0

## 0.19.0

### Minor Changes

- 071f0ff: New Facebook Pages and Instagram connectors, in beta (ADR 0046), signed in through the same Meta app
  as Meta Ads: a Page's organic views, video views, reactions, Meta's post engagements, follows,
  unfollows, follower count and reach by day, and an Instagram professional account's views, likes,
  comments, shares, saves, total interactions, follows, unfollows, follower count and reach. Choosing
  a Page after signing in offers its linked Instagram account in the same step; each stays its own
  connection and source. New metrics **Social views**, **Social saves**, **Platform's own
  engagements**, **Social engagement rate (views)** and **Social reach**, which is stored at the
  platform's own periods (a day, 7 or 28 days, a week or a month) and never added up. **Social
  engagements** now counts saves where a platform reports them, and only rows reporting likes,
  comments and shares. Every Meta sign-in asks for the Page and
  Instagram permissions beside ads_read; an existing Meta Ads login keeps working.

  Upgrade: none.

- c5d13dc: Organic post performance (ADR 0052). A new warehouse table, `wh.social_post_snapshot` (migration
  0107), holds each post's lifetime counters as read on a day, with its age then, so posts can be
  compared at the same age. Facebook Pages and Instagram read each post's counters every day for its
  first 30 days, then on days 60 and 90 (a new connection reads every post of the last two years once,
  at its real age); YouTube's come from its per-video days as running totals. A grant that can't read
  post insights skips them, and the account's totals keep syncing.

  New metrics measure posts at the same age: **Post views**, **Post reach**, **Post engagements**,
  **Post engagement rate**, **Posts measured** and views, reach and engagements **per post**, each at
  1, 7 and 30 days, by the day a post was published; and **Posts published**. They split by new post
  dimensions (`post.id`, `post.caption`, `post.format`, `post.published_date`, `post.weekday`,
  `post.hour`, the last three in the brand's time zone), which a custom field's rules can read.

  Post categories are fields over posts. A category set by hand on one post is kept in a lookup of
  the field's on `post.id`, which the field reads before its rules, so it always wins and is in the
  lookup's change log. The assistant can suggest categories from posts' captions as a lookup draft
  that does nothing until someone accepts it, and describes patterns between posts without saying a
  post caused a change in the account's numbers.

  A new **Social posts** page for each brand shows one organic account at a time: an account metric by
  day with a dot on each day a post went out (and, on its own axis, Google Analytics sessions from
  organic social or Shopify orders), the top posts at 1, 7 or 30 days, and each category of a field
  over posts against the period before. A category can be set on a post by hand there. When a grant
  can't read post insights, the page says which permission to grant.

  Upgrade: none.

### Patch Changes

- Updated dependencies [071f0ff]
- Updated dependencies [c5d13dc]
- Updated dependencies [144cb22]
  - @backcast/connector-meta-ads@0.19.0
  - @backcast/connector-facebook-pages@0.19.0
  - @backcast/connectors-sdk@0.19.0
