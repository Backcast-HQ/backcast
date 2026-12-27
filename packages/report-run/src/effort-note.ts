// Words about which metrics efforts are measured on (ADR 0042, item 61), shared by the server's
// messages and the target form, which runs in the browser.

/** Why an effort's targets offer only some metrics. */
export const EFFORT_METRICS_NOTE =
  "Efforts count only what their own campaigns, sends and flows report. Store-wide numbers such as Shopify's net sales or GA4's sessions aren't any campaign's, so an effort can't be measured on them.";

/** The target form's group of metrics the efforts read across their platforms. */
export const EFFORTS_GROUP = "Across the efforts' platforms, with each one's part";
