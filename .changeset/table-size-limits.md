---
"@backcast/connector-csv": minor
"@backcast/connector-sheets": minor
"@backcast/web": patch
---

Google Sheets connections have a size limit, as CSV files do: 50 MB a tab. Sheets and CSV files can also hold up to 100,000 different rows (day and text values) in any 90 days. Connecting a table past a limit says which one and what to do. If a connected table grows past it, its sync stops and the data already loaded stays.
