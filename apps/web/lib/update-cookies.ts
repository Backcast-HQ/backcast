// What someone did with the update notice, kept in their browser: read on the server to leave the
// notice out, and set by the notice's button. Nothing about it is stored on the server.

/** Set to a version when someone dismisses the ordinary notice for it. */
export const DISMISSED_COOKIE = "backcast-update-dismissed";
/** Set to a version when someone puts off its security notice: it comes back the next day. */
export const SNOOZED_COOKIE = "backcast-security-snoozed";
/** How long a security notice stays put off. */
export const SNOOZE_SECONDS = 24 * 60 * 60;
/** How long a dismissed ordinary notice stays dismissed. */
export const DISMISS_SECONDS = 365 * 24 * 60 * 60;
