---
"@backcast/docs": patch
"@backcast/web": patch
---

Adding a target, an engagement, a platform app and the like always says whether it worked, even when
the form had closed or the page had refreshed before the answer came. When there's no answer at all,
the form says so and keeps what you typed, instead of the page being replaced by an error.
