---
"@backcast/connector-google-ads": minor
"@backcast/db": minor
"@backcast/web": minor
"@backcast/docs": patch
---

Google Ads no longer uses developer tokens, which Google retired on September 9, 2026. Backcast never sends one, even from a login saved with one, and the connector's credentials no longer include one. Migration 0069 deletes the developer tokens still stored under Apps and makes every platform app's client ID required; the Apps page no longer lists developer tokens.

Google Ads access now comes from the access level of the Google Cloud project behind your Google client. A project with only Test access (`CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION`) now fails with a message saying the project needs Explorer, Basic or Standard access, with a link to Google's access levels page, and connecting through such a project says so instead of listing no accounts. The Add a Google client dialog and the docs explain access levels per Cloud project.
