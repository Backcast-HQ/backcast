---
"@backcast/web": minor
"@backcast/db": minor
---

The Apps page shows one card per platform (Google Ads, Meta, Shopify) with its apps as rows. Adding, editing and removing an app happen in a dialog. Editing renames an app, or replaces its secret after it was rotated on the platform; the client ID stays, since a different one is a different app. `@backcast/db` adds `updatePlatformApp`.
