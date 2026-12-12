---
"@backcast/semantic": minor
---

Conversion actions split by the `ad.` breakdowns (ADR 0035): ad conversions, ad leads, link
clicks, post engagements, appointments, and attributed orders and revenue split by ad group, ad and
device through the detail and device actions, and Google's own conversions by every ad breakdown.
A group, ad or device that spent with none of an action is 0, not missing. A platform whose
binding can't split (Meta's purchases by keyword) is left out with a `not_by_dimension` warning
naming it, as a breakdown that doesn't cover a platform already is, and each warning comes once.
