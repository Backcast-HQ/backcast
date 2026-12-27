---
"@backcast/web": minor
"@backcast/ui": patch
"@backcast/docs": patch
---

A share link opened with `?print=1` is laid out for a renderer to print: every page in order, in light colors, with the brand's logo and no controls, and `data-ready="true"` on the page's body once every chart has drawn. It also loads at the web app's address inside your own network when the public address is https. A chart whose code can't load now says so instead of staying blank.
