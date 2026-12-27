---
"@backcast/db": patch
"@backcast/web": patch
---

Refuse a master key that is malformed, a repeated byte or encoded text, and check it when the web app starts rather than on first use.
