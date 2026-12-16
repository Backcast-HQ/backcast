---
"@backcast/semantic": patch
"@backcast/web": patch
---

Queries inside one transaction now run one after another instead of together. They share one database connection, and starting a second query while the first is running is deprecated by the Postgres client (the "client.query() when the client is already executing a query" warning) and will be refused by its next major version.
