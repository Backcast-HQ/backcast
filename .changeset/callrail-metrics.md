---
"@backcast/semantic": minor
"@backcast/core": minor
"@backcast/web": minor
"@backcast/docs": patch
---

New call and form metrics from CallRail (ADR 0049), each asked for as CallRail's own (`@callrail`): **Calls**, **Answered calls**, **Missed calls**, **Voicemails**, **First-time calls**, **Qualified calls** (what your team marked a good lead), **Call answer rate**, **Call qualified rate**, **Average call duration**, **Call value**, **Form submissions**, **First-time form submissions**, **Qualified form submissions** and **Form submission value**. A day the connection has synced with no calls is 0, and a value no call that day had is no data, never 0. New breakdowns `call.source`, `call.medium`, `call.campaign` (as CallRail reports them, for calls and forms), `call.tracker`, `call.tracker_type` and `form.name`. **Leads** gain CallRail as a second source, `leads@callrail`, from the calls and form submissions a brand chooses, never added to GA4's leads; a custom metric adding the two carries the `attribution_overlap` warning. A brand with CallRail and no GA4 gets `leads@callrail` on its starter Dashboard. Generated metric docs (a Calls and forms page), the API docs and OpenAPI.

Upgrade: none.
