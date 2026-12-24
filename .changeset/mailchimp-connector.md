---
"@backcast/connector-mailchimp": minor
"@backcast/docs": patch
---

New Mailchimp connector package (ADR 0026): each email campaign that has sent, on the brand day it was sent, with its report's lifetime counts (sent, delivered, bounces, opens, clicks, unsubscribes) restated for 60 days, as HubSpot's marketing emails are. With a store connected to Mailchimp, the orders it attributes to each campaign and their total come too; with none they're unknown, never zero. It connects with a Mailchimp API key on the key's data center, checks on every run that the key still reaches the connected account, and reads counts only: no recipient, email address or activity record. RSS campaigns, automations and customer journeys aren't read: Mailchimp reports them as lifetime totals over many sends, with no day to put them on. A new docs page, Connectors → Mailchimp.

Upgrade: none.
