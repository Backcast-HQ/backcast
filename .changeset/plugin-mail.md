---
"@backcast/plugin-api": minor
"@backcast/db": minor
"@backcast/core": minor
"@backcast/web": minor
"@backcast/worker": minor
"@backcast/docs": patch
---

Plugins can send email through the install's own email setup with `core.mail.send` (cloud request CR-22): to a workspace's owners, its members or one member, in the core's layout, within hourly limits per kind, with every send recorded and listed by `core.mail.sent`.
