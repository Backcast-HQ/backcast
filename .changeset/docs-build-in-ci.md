---
"@backcast/docs": patch
---

The docs build again: the Integrations how-to no longer writes a bare `<connector>` in bold, which MDX read as an unclosed tag. CI now builds the docs site, so a page that doesn't compile fails the required check.
