---
"@backcast/ui": minor
"@backcast/web": patch
"@backcast/docs": patch
---

Bring in the Confluence mark from backcasthq.com. `@backcast/ui` exports `Mark` and `Logo` (the mark beside the name) next to `Wordmark`. The app's sidebar, phone header and sign-in pages show the logo, the app and docs have a favicon and an Apple touch icon, and the docs nav shows the mark. Signed-out visitors get the icons too, so the sign-in tab isn't blank.
