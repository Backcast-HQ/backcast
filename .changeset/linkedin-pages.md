---
"@backcast/connector-linkedin-pages": minor
"@backcast/connector-linkedin-ads": minor
"@backcast/warehouse": minor
"@backcast/semantic": minor
"@backcast/web": minor
"@backcast/worker": minor
"@backcast/docs": patch
---

New LinkedIn Pages connector, in beta (ADR 0022): a company page's organic impressions, clicks, reactions, comments, shares, net and paid follower gains and follower count by day, with the posts it published, from LinkedIn's Community Management API. It signs in through a LinkedIn app of its own, since LinkedIn allows that product only alone on an app; LinkedIn Ads' app and logins keep working. Until a LinkedIn Pages login works, the connection form and the LinkedIn row on Integrations say the app needs the Community Management API, and a sign-in through an app without it says so. A scope removed later stops only the streams that need it and asks for a fresh sign-in. **Social impressions**, **Social clicks**, **Paid followers gained** and **Social engagement rate** now answer for LinkedIn Pages, and **Social comments**, **Social shares** and **Social engagements** gain it as a source.

Upgrade: none.
