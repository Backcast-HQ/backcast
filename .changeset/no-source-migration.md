---
"@backcast/core": minor
"@backcast/db": minor
"@backcast/semantic": minor
"@backcast/goals": minor
"@backcast/reporting": minor
"@backcast/web": minor
---

No move to sources and no blend offers (ADR 0045). Backcast no longer rewrites saved reports, templates, Dashboards and targets to sources (neither as the web app starts nor when a report is opened, restored or made from a template), and offers no ready-made blends: none at brand setup, on the Overview, on the Fields page or in place of a total. Migration 0092 drops the offers and the record of brands moved. A module that still names a metric without its source says "Pick a metric", naming it. A target's change log and Backcast's own history entries stay. Removed: `offerReadyMadeBlends`, `BLEND_TEMPLATES` and the other ready-made blend exports of `@backcast/semantic`, the offer helpers of `@backcast/db`, `pointTargetsAt` and `linkProviders` of `@backcast/goals`, and `migrateDefinition` and the rest of `@backcast/reporting`'s migrate module.

Upgrade: nothing moves saved reports, targets or templates to sources any more. A module or target still on a metric without its source (`spend`) shows "Pick a metric" or isn't measured (`source_required`) until someone picks the metric on its source, or a custom metric your team builds over several sources. Open blend offers are dropped.
