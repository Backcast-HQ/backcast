---
"@backcast/semantic": minor
"@backcast/docs": patch
---

SMS metrics (ADR 0058). Klaviyo's and Omnisend's texts, stored in the email tables since their first sync, become reportable with no resync: `sms_sent`, `sms_delivered`, `sms_failed`, `sms_clicks`, `sms_unsubscribes`, `sms_conversions` and `sms_conversion_value`, and the rates `sms_click_rate`, `sms_unsubscribe_rate` and `sms_delivery_rate`, each a ratio of sums. Each is asked for by source (`sms_clicks@klaviyo`). There's no SMS open rate, and SMS never adds into the email metrics, which don't change. The `email.*` dimensions split the SMS metrics too. The metric reference's Email page becomes Email and SMS, and the Klaviyo, Omnisend and query API pages say what the SMS metrics read.

Upgrade: none.
