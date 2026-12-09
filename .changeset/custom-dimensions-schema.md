---
"@backcast/core": minor
"@backcast/db": minor
---

Custom dimensions (ADR 0014) get their table and helpers: a brand's own fields, made of ordered if/then rules over its campaigns with a fallback, and workspace templates that brands inherit until they override them. Migration 0026 adds `custom_dimensions`. The rule shape is a Zod schema in `@backcast/core`, and the helpers refuse a field that reads one that's missing, turned off or itself. Nothing in the app uses them yet.
