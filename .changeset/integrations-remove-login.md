---
"@backcast/db": minor
"@backcast/web": minor
"@backcast/docs": patch
---

Remove a login from **Integrations**. A login's page ends with **Remove login…**, which lists the connections it's the only login of before you confirm. Those connections stay, with their data, and pause until another login is linked. Nothing is revoked at the platform. New `removeLogin` query.
