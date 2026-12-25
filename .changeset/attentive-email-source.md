---
"@backcast/warehouse": minor
"@backcast/semantic": minor
"@backcast/goals": minor
"@backcast/docs": patch
---

Attentive as its own SMS and email source (ADR 0055). Its one-time messages load into the email tables as campaigns and its automated messages as flows, by channel, with the orders its Conversions feed attributes to them as `attentive_attributed_order`. Its texts feed the SMS metrics (`sms_clicks@attentive`, `sms_conversions@attentive` and so on) and its emails the email metrics (`open_rate@attentive`), never added into another platform's. Attentive's feed has no text delivery event, so a text's delivered is its sends: the catalog gains a rate-level source rule (`notFrom`, ADR 0058 item 2), and `sms_delivery_rate` has no Attentive source, so asking for `sms_delivery_rate@attentive` is refused, and a bare `sms_delivery_rate` leaves Attentive's rows out of both its parts, while its click and unsubscribe rates still read it. Effort discovery covers Attentive's messages. The metric reference lists Attentive where it feeds a metric. No migration.

Upgrade: none.
