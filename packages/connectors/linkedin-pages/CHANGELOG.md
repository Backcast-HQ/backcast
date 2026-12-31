# @backcast/connector-linkedin-pages

## 0.24.0

### Patch Changes

- @backcast/connectors-sdk@0.24.0
  - @backcast/connector-linkedin-ads@0.24.0

## 0.23.0

### Patch Changes

- Updated dependencies [25c5278]
  - @backcast/connectors-sdk@0.23.0
  - @backcast/connector-linkedin-ads@0.23.0

## 0.22.0

### Patch Changes

- Updated dependencies [cd005b4]
- Updated dependencies [3987cfc]
  - @backcast/connectors-sdk@0.22.0
  - @backcast/connector-linkedin-ads@0.22.0

## 0.21.0

### Patch Changes

- @backcast/connectors-sdk@0.21.0
  - @backcast/connector-linkedin-ads@0.21.0

## 0.20.0

### Minor Changes

- ca3ea18: LinkedIn Pages reads post snapshots (ADR 0052, section 6). A new `post_snapshots` stream reads each of the page's posts' lifetime counts from LinkedIn's share statistics (`shares=List(...)` and `ugcPosts=List(...)`, 20 posts a request) every 6 hours: daily for a post's first 30 days, then on days 60 and 90, and every post of the last 364 days once on a connection's first read. Each lands in `wh.social_post_snapshot` with impressions, unique impressions as reach, clicks, reactions as likes, comments and reposts; LinkedIn gives no views, video views or saves per post. A grant without `r_organization_social` lands nothing and says so in the stream's cursor for the Posts tab, while the page's totals keep syncing. Post engagements, post reach and posts measured (and their per-post forms) now read LinkedIn; post views and the post engagement rate say they have no LinkedIn source instead of answering no data, and posts published counts LinkedIn's posts.

  Upgrade: none.

### Patch Changes

- Updated dependencies [c2efebf]
- Updated dependencies [34d1d3c]
  - @backcast/connectors-sdk@0.20.0
  - @backcast/connector-linkedin-ads@0.20.0

## 0.19.0

### Minor Changes

- a00eb29: New LinkedIn Pages connector, in beta (ADR 0022): a company page's organic impressions, clicks, reactions, comments, shares, net and paid follower gains and follower count by day, with the posts it published, from LinkedIn's Community Management API. It signs in through a LinkedIn app of its own, since LinkedIn allows that product only alone on an app; LinkedIn Ads' app and logins keep working. Until a LinkedIn Pages login works, the connection form and the LinkedIn row on Integrations say the app needs the Community Management API, and a sign-in through an app without it says so. A scope removed later stops only the streams that need it and asks for a fresh sign-in. **Social impressions**, **Social clicks**, **Paid followers gained** and **Social engagement rate** now answer for LinkedIn Pages, and **Social comments**, **Social shares** and **Social engagements** gain it as a source.

  Upgrade: none.

### Patch Changes

- Updated dependencies [a00eb29]
  - @backcast/connector-linkedin-ads@0.19.0
  - @backcast/connectors-sdk@0.19.0
