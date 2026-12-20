---
"@backcast/db": minor
"@backcast/warehouse": minor
---

The warehouse gains the call and form submission tables of ADR 0049, named for the subject so any call tracking provider can fill them: `wh.call_daily` (inbound calls per day by tracker, source, medium and campaign, with answered, voicemail, first-time, scored and valued counts and talk time), `wh.form_submission_daily` (submissions per day by form name, source, medium and campaign) and `wh.call_trackers` (each tracking number's name and kind, never the number). They hold counts, never a record per call: no caller number, name, recording or form field is stored. Brands keep which CallRail calls and form submissions count as their leads (`lead_call_rule`, `lead_forms`, both `none` until chosen).

Upgrade: none.
