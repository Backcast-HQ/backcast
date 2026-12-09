---
"@backcast/goals": minor
---

Adds `listTargetVersions`: a target's values over time, latest first, each with the days it held. It is held to the target's client and workspace like the other goals helpers, and takes a `reader`: a `client` reader never gets an internal target's history.
