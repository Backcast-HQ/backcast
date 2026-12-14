---
"@backcast/plugin-api": minor
"@backcast/web": patch
---

`@backcast/plugin-api` re-exports a brand's theme derivation from `@backcast/branding`: `brandTheme`, `themeCss`, `tileColors` and `THEME_TOKENS`, with their types. A plugin that draws a brand's colors gets exactly what the brand's pages show, without importing another core package.
