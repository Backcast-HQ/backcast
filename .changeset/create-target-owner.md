---
"@backcast/goals": minor
---

`createTarget` checks the engagement or effort itself: a missing one, or another client's, gets `GoalNotFoundError`, and an archived one is refused with `GoalRuleError`. A target the client sees from the start needs `createdBy`, recorded as who shared it and when, as `setTargetVisibility` records a later share.
