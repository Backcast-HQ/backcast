---
"@backcast/connector-semrush": minor
---

New Semrush connector package (ADR 0022): a domain's monthly organic and paid figures and its backlink profile, for the brand's own domain and the competitors saved on the brand, and Position Tracking's daily rankings for the campaigns set up in the Semrush account. It brings the team's own API key in every edition, checks the key's unit balance (a free call) before every read and never starts one the balance can't pay for, and says what's missing (API access, units, a Position Tracking campaign) rather than showing it as no data.

Upgrade: none.
