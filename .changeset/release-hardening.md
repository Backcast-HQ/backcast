---
---

Release workflow hardening: no job holding the release app token runs npm code, images publish only from tags on main and carry signed build provenance, and Dependabot keeps dependencies current.
