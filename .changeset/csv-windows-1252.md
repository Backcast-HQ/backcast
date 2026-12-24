---
"@backcast/connector-csv": patch
---

CSV files saved as Windows-1252 decode the same on every Node release: a euro sign and curly quotes no longer turn into control characters on Node versions whose TextDecoder reads windows-1252 as Latin-1.
