// Where the person who owns a login removes an app's access at the platform (ADR 0010, "Removing a
// login"). Removing a login from Backcast deletes only Backcast's copy of its credentials; revoking
// at the platform reaches further (Google's ends the whole grant for the OAuth client), so it's
// the person's own act, on the platform's own page. Only pages the platform documents are linked:
// a platform with none (TikTok's is inside Business Center with no address of its own, Klaviyo's
// in each account's integrations, Choozle uses API keys) gets words, not a link.

export interface RevokeAccess {
  /** The platform's page for removing an app's access. */
  href: string;
  /** What the page is called there, for the link's words. */
  page: string;
}

const GOOGLE: RevokeAccess = {
  href: "https://myaccount.google.com/connections",
  page: "Third-party apps & services in your Google Account",
};

const META: RevokeAccess = {
  href: "https://www.facebook.com/settings?tab=business_tools",
  page: "Business integrations in your Facebook settings",
};

const LINKEDIN: RevokeAccess = {
  href: "https://www.linkedin.com/psettings/permitted-services",
  page: "Permitted services in your LinkedIn settings",
};

/** Each provider's page, where the platform documents one. */
export const REVOKE_ACCESS: Readonly<Record<string, RevokeAccess>> = {
  "google-ads": GOOGLE,
  ga4: GOOGLE,
  gsc: GOOGLE,
  sheets: GOOGLE,
  "merchant-center": GOOGLE,
  youtube: GOOGLE,
  "meta-ads": META,
  "facebook-pages": META,
  instagram: META,
  shopify: {
    href: "https://admin.shopify.com/settings/apps",
    page: "Apps in your Shopify admin's settings",
  },
  "linkedin-ads": LINKEDIN,
  "linkedin-pages": LINKEDIN,
  hubspot: {
    href: "https://app.hubspot.com/l/connected-apps/installed",
    page: "Connected apps in your HubSpot settings",
  },
};

/** The provider's page for removing an app's access, or null where it documents none. */
export function revokeAccess(provider: string): RevokeAccess | null {
  return REVOKE_ACCESS[provider] ?? null;
}
