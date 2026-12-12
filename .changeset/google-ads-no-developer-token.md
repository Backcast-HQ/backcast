---
"@backcast/connector-google-ads": minor
"@backcast/db": minor
"@backcast/web": minor
"@backcast/docs": patch
---

Google Ads no longer uses developer tokens, which Google retired on September 9, 2026. The connector never sends the `developer-token` header, even from a login saved with one, and drops `developerToken` from its credentials. A Google Cloud project with only Test access (`CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION`) now fails with `CloudProjectNotApprovedError`, whose message says the project needs Explorer, Basic or Standard access and links Google's access levels page; connecting through such a project says so instead of listing no accounts. Migration 0069 deletes the developer tokens still stored under Apps and makes every platform app's client ID required; its down allows them again with a nullable client ID. The Apps page no longer lists retired developer tokens, and the Add a Google client dialog explains Google Ads access levels. The docs explain access levels per Cloud project.
