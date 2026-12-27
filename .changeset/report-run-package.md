---
"@backcast/report-run": patch
"@backcast/semantic": patch
"@backcast/core": patch
"@backcast/ui": patch
"@backcast/web": patch
---

Internal: the code that runs a saved report and puts its answers into rows and words moves out of the web app into `@backcast/report-run`, so the worker can use it. Nothing changes on any page.
