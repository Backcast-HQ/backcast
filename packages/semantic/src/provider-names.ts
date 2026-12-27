// The platforms' names, as people read them. Pure and dependency-free, so any component can use it.

const PROVIDERS: Record<string, string> = {
  shopify: "Shopify",
  "google-ads": "Google Ads",
  "meta-ads": "Meta Ads",
  "tiktok-ads": "TikTok Ads",
  tiktok: "TikTok",
  "microsoft-ads": "Microsoft Advertising",
  "linkedin-ads": "LinkedIn Ads",
  "linkedin-pages": "LinkedIn Pages",
  "amazon-ads": "Amazon Ads",
  "pinterest-ads": "Pinterest Ads",
  pinterest: "Pinterest",
  "snapchat-ads": "Snapchat Ads",
  "reddit-ads": "Reddit Ads",
  choozle: "Choozle",
  criteo: "Criteo",
  adroll: "AdRoll",
  mntn: "MNTN",
  ga4: "Google Analytics 4",
  gsc: "Google Search Console",
  klaviyo: "Klaviyo",
  hubspot: "HubSpot",
  impact: "Impact.com",
  mailchimp: "Mailchimp",
  callrail: "CallRail",
  recharge: "Recharge",
  skio: "Skio",
  semrush: "Semrush",
  okendo: "Okendo",
  omnisend: "Omnisend",
  attentive: "Attentive",
  "judge-me": "Judge.me",
  yotpo: "Yotpo",
  sheets: "Google Sheets",
  csv: "CSV",
  youtube: "YouTube",
  "facebook-pages": "Facebook Pages",
  instagram: "Instagram",
};

/** The platform's name for people, or its id if it's one we don't know. */
export function providerName(provider: string): string {
  return PROVIDERS[provider] ?? provider;
}
