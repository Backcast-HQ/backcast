---
"@backcast/db": minor
"@backcast/warehouse": minor
---

The warehouse can hold ad platform detail below the campaign (migration 0065, ADR 0035). It adds:

- ad groups, ads and Google keywords, with their names;
- spend and results by ad group, ad, device, keyword and search term;
- conversion actions by ad and by device;
- Google's search impression share, stored as the counts behind it;
- on the campaign facts: Google's all and view-through conversions and cart revenue, LinkedIn's landing page clicks, and video watch depth.

LinkedIn's landing page clicks and TikTok's 2-second, 6-second and 100% video counts load from now on, and fill from data already landed. The other new tables stay empty until their connectors land.
