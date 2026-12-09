---
"@backcast/connector-csv": patch
"@backcast/web": patch
---

CSV links are checked against the address each connection actually goes to, in the connect wizard and on every scheduled sync, on the first request and every redirect. A name that resolves to a private, loopback, link-local or other non-public address, including IPv6 forms that carry one, is refused before anything is sent, and a name that changes address after the check can't reach anything else. Self-hosters can set `BACKCAST_CSV_ALLOW_PRIVATE=on` to read files from their own network.
