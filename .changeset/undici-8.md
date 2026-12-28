---
"@backcast/ai": patch
"@backcast/connectors-sdk": patch
---

Requests to platforms and AI providers go through undici 8, keeping to HTTP/1.1 as before. Running Backcast from source needs Node 22.19 or later; the Docker image already has it.
