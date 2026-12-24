// The short label in a platform's tile, until platforms have logos. Pure, so it's tested without
// a page.
import { initials } from "./initials.ts";

/** The id of the "Google, several products" row on Add a connection. */
export const GOOGLE_SEVERAL = "google";

/**
 * Labels for the platforms whose initials would clash: "GA" would be both Google Ads and Google
 * Analytics 4, "GS" Search Console, Sheets and the several-products row, and Shopify's "SH" only
 * differs from Sheets' "Sh" in case; Yotpo and YouTube would both be "Yo". Every other platform keeps its initials.
 */
const LABELS: Readonly<Record<string, string>> = {
  [GOOGLE_SEVERAL]: "G",
  "google-ads": "Ads",
  ga4: "GA4",
  gsc: "GSC",
  // "MA" would be Meta Ads too.
  "microsoft-ads": "MS",
  // "MA" would be Meta Ads too, and "MC" Merchant Center by its id.
  mailchimp: "Mail",
  sheets: "Sh",
  shopify: "Shop",
  // "Yo" would be YouTube too.
  yotpo: "Yot",
};

/** A platform's tile label: its own short label, or the initials of its name. */
export function platformTile(provider: string, name: string): string {
  return LABELS[provider] ?? initials(name);
}
