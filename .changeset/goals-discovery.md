---
"@backcast/goals": minor
"@backcast/worker": minor
"@backcast/db": minor
---

After each sync, every paid campaign, email campaign and flow with data on a connection in reports becomes an effort: live, unassigned to an engagement, and linked to its object (ADR 0011). Its name follows the platform's and its dates follow the data until a person edits them; an object that has had no data for a week gets an end date. Klaviyo sends take their own channel (email, SMS or push). Archived efforts keep their links, so their campaigns never come back. Each effort link keeps its object's first and last day of data (migration 0015), so an effort linked to campaigns on several connections takes its dates from all of them.
