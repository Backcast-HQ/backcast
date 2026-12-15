---
"@backcast/semantic": minor
"@backcast/web": minor
---

The Fields page picks dimensions (ADR 0043, step 1, second part), behind `BACKCAST_LOOKUP_TABLES`. A rule's condition can read any dimension a source reports, such as a page, a landing page, a UTM source or an ad group, and its value can be a field as it is. While you write it, **Resolves to** lists the dimension's values over the last 30 days on each source that has it, by that source's own measure (page views for a page, sessions for a landing page, spend for an ad dimension, net sales for a store's), one table per source, never added together.
