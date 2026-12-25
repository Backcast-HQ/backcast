// The connectors in beta: built from each platform's API reference and tested against responses
// shaped from it, but not yet synced from a real account and checked against the platform's own
// reporting. Each comes off this list, one at a time, once it has been. The docs' connector table
// (apps/docs/content/docs/connectors/index.mdx) marks the same ones Beta: change them together. No
// database here, so the browser can share it.

/** Provider ids, as in lib/connectors.ts. */
export const BETA_CONNECTORS: ReadonlySet<string> = new Set([
  "adroll",
  "amazon-ads",
  "attentive",
  "callrail",
  "choozle",
  "criteo",
  "facebook-pages",
  "http",
  "hubspot",
  "impact",
  "instagram",
  "judge-me",
  "linkedin-ads",
  "linkedin-pages",
  "mailchimp",
  "merchant-center",
  "microsoft-ads",
  "mntn",
  "okendo",
  "omnisend",
  "pinterest",
  "pinterest-ads",
  "recharge",
  "skio",
  "reddit-ads",
  "semrush",
  "sheets",
  "snapchat-ads",
  "tiktok",
  "tiktok-ads",
  "yotpo",
]);

export function isBeta(provider: string): boolean {
  return BETA_CONNECTORS.has(provider);
}

/** What connecting a beta connector says, so its numbers are checked before they're relied on. */
export function betaNote(name: string): string {
  return `${name} is in beta: it hasn't been checked against a real ${name} account yet. Compare a few days' totals with what ${name} reports before you rely on them.`;
}
