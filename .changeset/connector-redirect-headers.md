---
"@backcast/connectors-sdk": patch
---

Security: `ctx.http` follows redirects itself and drops every credential header, not just `Authorization`, on a redirect to another origin.
