---
"@backcast/ai": minor
"@backcast/connectors-sdk": minor
"@backcast/web": minor
---

AI base URLs reach public addresses only, unless the operator lists addresses on the server's own
network in `BACKCAST_AI_EGRESS_ALLOW`: comma-separated `host:port` entries, and IP addresses or CIDR
ranges with an optional port, such as `host.docker.internal:11434`. `BACKCAST_AI_PRIVATE_URLS` is
removed. A base URL the server may not reach gets one message on the settings form, saying the
operator must add it there. The quick start image allows Ollama's and LM Studio's default local
ports; Compose allows nothing by default. The connector SDK exports `parseAddressRange`, the parser
`BACKCAST_EGRESS_ALLOW` uses.

Upgrade: if a workspace uses a model on your own network (Ollama, LM Studio, a server on your LAN),
set `BACKCAST_AI_EGRESS_ALLOW` on the web app to its host and port, such as
`host.docker.internal:11434` or `ollama:11434`, before you start the new version, or its assistant
stops answering. Remove `BACKCAST_AI_PRIVATE_URLS` from your `.env`; it's ignored.

Security: AI base URLs no longer reach private and loopback addresses by default.
