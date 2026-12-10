---
"@backcast/connector-hubspot": minor
"@backcast/db": minor
"@backcast/goals": minor
"@backcast/semantic": minor
"@backcast/warehouse": minor
"@backcast/web": minor
"@backcast/worker": minor
---

A HubSpot connector (ADR 0022), connected with a private app's access token. It reads new contacts per day by lifecycle stage and original source, as counts with no contact data; deals as records, replaced whole when they change and removed when HubSpot archives them; and marketing emails, with their lifetime counts and no attributed conversions, kept out of the shared email metrics until HubSpot's open and click counts are known to match (#104). Each marketing email becomes an email campaign effort. A HubSpot connection counts the brand's reporting days. New catalog metrics: `crm_contacts`, `deals_created`, `pipeline_created`, `deals_won`, `deals_lost`, `deals_closed`, `won_revenue`, `won_deals_with_amount`, `deal_win_rate` and `average_deal_size`. Migration 0042 adds `wh.crm_contact_daily`, `wh.crm_deals` and `wh.crm_pipelines`, makes email campaign conversions nullable, and adds the `hubspot` platform app kind. A group-restated warehouse mapping can now upsert names into a dimension table, as window mappings do. See "HubSpot" in the connector docs.
