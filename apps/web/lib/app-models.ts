// How each connector gets access, in one place: the ways in it supports, the recommended one
// first, and a sentence of guidance for each. The Apps page and the docs read this, so what one
// says about a platform the other says too. No database or connector code here, so the browser can
// share it.
import type { PlatformAppKind } from "@backcast/db";

/**
 * - `agency-app`: one developer app the workspace adds under Apps, signed in through for every
 *   brand (each sign-in reaches whatever the signed-in user, or the installing account, can).
 * - `brand-app`: an app made for one brand's own account, signed in through or pasted.
 * - `token`: a token or refresh token pasted on the connection form.
 * - `key`: a key or service credential made in one account and pasted.
 * - `link`: a file's link, with an optional header for files behind a login.
 */
export type AppModelKind = "agency-app" | "brand-app" | "token" | "key" | "link";

export interface AppModel {
  kind: AppModelKind;
  /** The workspace app it signs in through, added under Apps; absent where nothing is added. */
  app?: PlatformAppKind;
  /** What it is, in a few words. */
  title: string;
  /** When to use it and what to make, in a sentence or two. */
  guidance: string;
}

export interface ConnectorAppModels {
  /** The provider id, as in lib/connectors.ts. */
  provider: string;
  name: string;
  /** Recommended first. */
  models: readonly AppModel[];
}

const googleClient = (reach: string): AppModel => ({
  kind: "agency-app",
  app: "google",
  title: "One Google client for every brand",
  guidance: `Add a Google client under Apps once, then sign in as a Google user who ${reach}. One client serves every Google connector.`,
});

const googleToken: AppModel = {
  kind: "token",
  title: "A pasted refresh token",
  guidance:
    "Paste a Google client's ID and secret with a refresh token granted to it, if you'd rather not add the client to Backcast.",
};

const MODELS: readonly ConnectorAppModels[] = [
  {
    provider: "google-ads",
    name: "Google Ads",
    models: [
      googleClient(
        "can open the accounts, best through your manager account, so one login reaches every brand",
      ),
      googleToken,
    ],
  },
  {
    provider: "ga4",
    name: "Google Analytics 4",
    models: [googleClient("has the Viewer role on each brand's properties"), googleToken],
  },
  {
    provider: "gsc",
    name: "Google Search Console",
    models: [googleClient("is a user of each brand's properties"), googleToken],
  },
  {
    provider: "merchant-center",
    name: "Google Merchant Center",
    models: [googleClient("can open the accounts, or an advanced account above them"), googleToken],
  },
  {
    provider: "sheets",
    name: "Google Sheets",
    models: [googleClient("can open the sheets"), googleToken],
  },
  {
    provider: "meta-ads",
    name: "Meta Ads",
    models: [
      {
        kind: "agency-app",
        app: "meta",
        title: "One Meta app for every brand",
        guidance:
          "Add your Meta app under Apps once, then sign in as a person your business portfolio assigns each brand's ad accounts to.",
      },
      {
        kind: "token",
        title: "A pasted system user token",
        guidance:
          "Paste a system user token with ads_read from your business portfolio. It doesn't expire and isn't tied to a person.",
      },
    ],
  },
  {
    provider: "tiktok-ads",
    name: "TikTok Ads",
    models: [
      {
        kind: "agency-app",
        app: "tiktok",
        title: "One TikTok app for every brand",
        guidance:
          "Add your TikTok for Business developer app under Apps once, then sign in as a user your Business Center assigns the advertisers to.",
      },
      {
        kind: "token",
        title: "A pasted access token",
        guidance:
          "Paste an access token from the app's authorization, with the app's ID and secret.",
      },
    ],
  },
  {
    provider: "linkedin-ads",
    name: "LinkedIn Ads",
    models: [
      {
        kind: "agency-app",
        app: "linkedin",
        title: "One LinkedIn app for every brand",
        guidance:
          "Add your LinkedIn developer app, with the Advertising API product, under Apps once, then sign in as a member with a role on each brand's ad accounts.",
      },
      {
        kind: "token",
        title: "A pasted refresh token",
        guidance:
          "Paste the app's client ID and secret with a refresh token from the Developer Portal's token tool.",
      },
    ],
  },
  {
    provider: "shopify",
    name: "Shopify",
    models: [
      {
        kind: "agency-app",
        app: "shopify",
        title: "One public Shopify app for every store",
        guidance:
          "Add a public app from your Partner organization under Apps once; each store installs it when someone signs in with the store's domain.",
      },
      {
        kind: "brand-app",
        app: "shopify",
        title: "A custom app in each store's organization",
        guidance:
          "Made in the Dev Dashboard of the store's own organization, it serves only that store. Add it under Apps to sign in, or paste its client ID and secret.",
      },
      {
        kind: "token",
        title: "A token from an older custom app",
        guidance:
          "A store with an app made in its admin before 2026 can paste that app's Admin API access token.",
      },
    ],
  },
  {
    provider: "klaviyo",
    name: "Klaviyo",
    models: [
      {
        kind: "key",
        title: "A private API key per account",
        guidance:
          "Make a read-only private API key in each brand's Klaviyo account and paste it. A key reaches one account.",
      },
    ],
  },
  {
    provider: "hubspot",
    name: "HubSpot",
    models: [
      {
        kind: "key",
        title: "A service key per portal",
        guidance:
          "Make a service key with read access to contacts and deals in each brand's portal and paste it. A private app's token works too.",
      },
    ],
  },
  {
    provider: "choozle",
    name: "Choozle",
    models: [
      {
        kind: "key",
        title: "One API profile for every account it's added to",
        guidance:
          "Paste an API profile's email and the secret key Choozle sends for it. Ask an admin to add the profile to each brand's account, and one login reaches them all.",
      },
    ],
  },
  {
    provider: "csv",
    name: "CSV file",
    models: [
      {
        kind: "link",
        title: "A file's link",
        guidance:
          "Paste an https link to the file. For files behind a login, add the Authorization header and the host it's sent to.",
      },
    ],
  },
];

/** Every connector, in alphabetical order by name, as the connection picker lists them. */
export const APP_MODELS: readonly ConnectorAppModels[] = [...MODELS].sort((a, b) =>
  a.name.localeCompare(b.name, "en"),
);

export function appModels(provider: string): ConnectorAppModels | undefined {
  return APP_MODELS.find((c) => c.provider === provider);
}

/** The connectors that sign in through a workspace app of this kind, by name. */
export function connectorsUsing(kind: PlatformAppKind): string[] {
  return APP_MODELS.filter((c) => c.models.some((m) => m.app === kind)).map((c) => c.name);
}

/** What the kind of a way in is called, as a short tag beside it. */
export const MODEL_KIND_LABELS: Readonly<Record<AppModelKind, string>> = {
  "agency-app": "App for every brand",
  "brand-app": "App per brand",
  token: "Pasted token",
  key: "Pasted key",
  link: "Link",
};
