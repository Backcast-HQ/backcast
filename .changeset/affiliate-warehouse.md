---
"@backcast/db": minor
"@backcast/warehouse": minor
---

The warehouse gains the affiliate tables of ADR 0056, named for the subject so any affiliate network can fill them: `wh.affiliate_action_daily` (actions per day by partner, state and currency, with the count, sale amount and commission), `wh.affiliate_click_daily` (clicks per day by partner, where a network gives them) and `wh.affiliate_partners` (each partner's latest name). States are `pending`, `approved` and `reversed`, as of the latest sync. Impact.com's `affiliate_action_daily` stream has its warehouse mapping. Nothing about an order or a customer is stored.

Upgrade: none.
