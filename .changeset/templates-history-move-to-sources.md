---
"@backcast/db": patch
"@backcast/web": patch
---

Templates and older report versions move to sources when used (ADR 0042), behind `BACKCAST_SOURCED_METRICS`. A report made from a template saved before metrics by source, an older version restored, or a host template's new version taken is moved to the brand's sources at once, as Backcast, with the same blends offered as the move of saved reports; Add tab shows a page template as it would read for the brand.

Upgrade: none
