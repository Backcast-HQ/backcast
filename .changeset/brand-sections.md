---
"@backcast/web": minor
"@backcast/docs": patch
---

Brand settings no longer assume a brand has both online sales and leads. A store shows an Online sales section and an "Add leads" button; a lead generation business shows Leads and an "Add online sales" button. Either half can be removed while the other remains. Removing leads keeps the chosen key events, so adding leads back restores them. The kind of business is still chosen when a brand is added.
