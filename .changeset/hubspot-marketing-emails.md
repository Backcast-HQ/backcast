---
"@backcast/connector-hubspot": minor
"@backcast/db": minor
"@backcast/warehouse": minor
"@backcast/semantic": minor
"@backcast/goals": minor
"@backcast/web": patch
---

HubSpot marketing emails (ADR 0026). The HubSpot connector gains a `marketing_emails` stream: each email that has sent, on the day it was published, with its sent, delivered, bounced, open, click and unsubscribe counts, re-read for 60 days. They land in the email tables as HubSpot's own source (`delivered@hubspot`, `open_rate@hubspot` and so on), never added into Klaviyo's, and each email becomes an effort. HubSpot attributes no orders to an email, so migration 0101 lets an email's conversions be unknown (all three columns null together), and email conversions stay Klaviyo's alone. A portal without Marketing Hub, or a key without the `content` scope, reads no emails and stays healthy.

Upgrade: none. The migration runs on start. Add the `content` scope to a HubSpot key to load its portal's marketing emails.
