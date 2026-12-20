---
"@backcast/web": minor
"@backcast/core": minor
"@backcast/db": minor
"@backcast/docs": patch
---

Fields can be drafted (ADR 0037). Two kinds of AI draft, `field` and `field_change`, hold a new field of the brand, or new rules, fallback or name for one of its fields, as the field editor saves them. The Fields page opens one above the fields with who drafted it, its summary and its rules in words (a change shows the rules now beside the rules as drafted); **Review and accept** opens the field editor filled in, with its live preview, and **Accept** runs New field's or Save field's own save with every check again. A change to a field someone saved or removed since the draft was made says so and can only be discarded, so it never overwrites their change. A drafted name or value with a number the check couldn't trace keeps Accept off until it's changed or ticked as checked. AI drafts now return the subject they were drafted against. The assistant and MCP tools that make these drafts follow in the next change.

Upgrade: none.
