---
"@backcast/web": minor
"@backcast/worker": minor
"@backcast/connector-sheets": minor
---

Connect a Google Sheets tab from **Add a connection**: sign in with Google (`spreadsheets.readonly`)
or paste a login, paste the sheet's link, pick the tab, and choose what each column holds (date,
text, number or skip) with sample values from each column. The mapping is checked as it's made and
again against the sheet before saving. The worker syncs sheets into raw; reports don't read them yet.
