---
"@backcast/web": patch
"@backcast/docs": patch
---

Security headers on every response. Pages send a Content-Security-Policy with a fresh nonce per request (scripts run only with it, no other site may frame the app, forms may only lead to this app and the platforms' consent pages), plus `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` (share links and operate-as links keep their stricter ones) and a `Permissions-Policy` that turns off device features. Next no longer sends `X-Powered-By`. The bundled Caddy sends `Strict-Transport-Security` and drops its `Server` header; the self-hosting docs say what another reverse proxy should send.

Upgrade: none with the bundled Caddy. Behind another reverse proxy, send `Strict-Transport-Security` from it.
