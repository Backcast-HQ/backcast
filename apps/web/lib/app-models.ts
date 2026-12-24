// How each connector gets access, in one place: the ways in it supports, the recommended one
// first, and a sentence of guidance for each. The Apps page groups connectors by it and links to
// each one's docs page, whose "Ways to connect" section mirrors it (test/app-models.test.ts checks
// the titles), as does the table in how-to/add-platform-apps.mdx: change them together. No
// database or connector code here, so the browser can share it.
import type { PlatformAppKind } from "@backcast/db";

/**
 * - `agency-app`: one developer app the workspace adds under Integrations, signed in through for every
 *   brand (each sign-in reaches whatever the signed-in user, or the installing account, can).
 * - `brand-app`: an app made for one brand's own account, signed in through or pasted.
 * - `token`: a token or refresh token pasted on the connection form.
 * - `key`: a key or service credential made in one account and pasted.
 * - `link`: a file's link, with an optional header for files behind a login.
 */
export type AppModelKind = "agency-app" | "brand-app" | "token" | "key" | "link";

export interface AppModel {
  kind: AppModelKind;
  /** The workspace app it signs in through, added under Integrations; absent where nothing is added. */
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
  /**
   * A product the platform app must have for this connector beyond what its other connectors need
   * (ADR 0052, section 6): said on the connection form, and on Integrations until a working login
   * shows an app has it.
   */
  needs?: AppNeeds;
}

export interface AppNeeds {
  /** The product, as the platform names it, for a short label ("needs …"). */
  product: string;
  /** What to set up and why, in a sentence or two. */
  text: string;
  /** The docs page's section on setting it up. */
  anchor: string;
}

const googleClient = (reach: string): AppModel => ({
  kind: "agency-app",
  app: "google",
  title: "One Google client for every brand",
  guidance: `Add a Google client under Integrations once, then sign in as a Google user who ${reach}. One client serves every Google connector.`,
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
    provider: "youtube",
    name: "YouTube",
    models: [googleClient("owns the channel, or manages its Brand Account"), googleToken],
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
          "Add your Meta app under Integrations once, then sign in as a person your business portfolio assigns each brand's ad accounts to, or who has access to them directly.",
      },
      {
        kind: "token",
        title: "A pasted system user token",
        guidance:
          "Paste a system user token with ads_read from your business portfolio, set never to expire. It isn't tied to a person. A long-lived user token works too.",
      },
    ],
  },
  {
    provider: "facebook-pages",
    name: "Facebook Pages",
    models: [
      {
        kind: "agency-app",
        app: "meta",
        title: "The same Meta app as Meta Ads",
        guidance:
          "Sign in through your Meta app as a person with a task on each brand's Page, directly or through your business portfolio. Backcast asks Meta for the Page's own token on each sync and never stores it.",
      },
      {
        kind: "token",
        title: "A pasted user token",
        guidance:
          "Paste a long-lived user token with pages_show_list, pages_read_engagement and read_insights, from a person with a task on the Page.",
      },
    ],
  },
  {
    provider: "instagram",
    name: "Instagram",
    models: [
      {
        kind: "agency-app",
        app: "meta",
        title: "The same Meta app as Meta Ads",
        guidance:
          "Sign in through your Meta app as a person with a task on the Facebook Page each brand's Instagram professional account is linked to. Choosing a Page after signing in offers its Instagram account in the same step.",
      },
      {
        kind: "token",
        title: "A pasted user token",
        guidance:
          "Paste a long-lived user token with pages_show_list, instagram_basic and instagram_manage_insights, from a person with a task on the linked Page.",
      },
    ],
  },
  {
    provider: "tiktok",
    name: "TikTok",
    models: [
      {
        kind: "agency-app",
        app: "tiktok",
        title: "The workspace's TikTok app, signed in by the account holder",
        guidance:
          "Turn on the TikTok Accounts permission on the TikTok app the workspace already uses for TikTok Ads, allow its account holder redirect URL, and have each brand's account holder sign in.",
      },
      {
        kind: "token",
        title: "A pasted refresh token",
        guidance:
          "Paste the app's ID and secret with a refresh token from the account holder's authorization.",
      },
    ],
    needs: {
      product: "the TikTok Accounts permission",
      text: "TikTok signs in the account holder through the workspace's TikTok app once its TikTok Accounts permission is on, after TikTok's Accounts API access form, with the account holder redirect URL allowed. That URL must be https with no port. TikTok Ads keeps working as it is.",
      anchor: "set-up-the-tiktok-app",
    },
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
          "Add your TikTok for Business developer app under Integrations once, then sign in as a user your Business Center assigns the advertisers to.",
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
          "Add your LinkedIn developer app, with the Advertising API product, under Integrations once, then sign in as a member with a role on each brand's ad accounts.",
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
    provider: "linkedin-pages",
    name: "LinkedIn Pages",
    models: [
      {
        kind: "agency-app",
        app: "linkedin",
        title: "A LinkedIn app with the Community Management API",
        guidance:
          "Add a second LinkedIn developer app under Integrations, with the Community Management API as its only product, then sign in as a super admin of each brand's LinkedIn Page.",
      },
      {
        kind: "token",
        title: "A pasted refresh token",
        guidance:
          "Paste that app's client ID and secret with a refresh token granted to it by a page super admin.",
      },
    ],
    needs: {
      product: "the Community Management API",
      text: "LinkedIn Pages signs in through a LinkedIn app with the Community Management API product. LinkedIn allows that product only alone on an app, so it's a different app from the one LinkedIn Ads uses, which keeps working as it is.",
      anchor: "set-up-a-linkedin-app",
    },
  },
  {
    provider: "microsoft-ads",
    name: "Microsoft Advertising",
    models: [
      {
        kind: "agency-app",
        app: "microsoft",
        title: "One Microsoft app for every brand",
        guidance:
          "Register an app with the Microsoft identity platform and add it under Integrations once, with your agency's Microsoft Advertising developer token, then sign in as a user who can open each brand's accounts, best through your manager account.",
      },
      {
        kind: "token",
        title: "A pasted refresh token",
        guidance:
          "Paste the app's client ID and secret and your developer token with a refresh token granted to the app.",
      },
    ],
  },
  {
    provider: "amazon-ads",
    name: "Amazon Ads",
    models: [
      {
        kind: "agency-app",
        app: "amazon",
        title: "One Amazon app for every brand",
        guidance:
          "Add your Login with Amazon client, approved for the Amazon Ads API, under Integrations once, then sign in as an Amazon user invited to each brand's advertising accounts, in their region.",
      },
      {
        kind: "token",
        title: "A pasted refresh token",
        guidance:
          "Paste a Login with Amazon client's ID and secret, approved for the Amazon Ads API, with a refresh token granted to it by a user with access to the advertising accounts.",
      },
    ],
  },
  {
    provider: "pinterest",
    name: "Pinterest",
    models: [
      {
        kind: "agency-app",
        app: "pinterest",
        title: "The workspace's Pinterest app",
        guidance:
          "Sign in through the Pinterest app the workspace uses for Pinterest Ads, as the profile's owner or a person each brand's ad accounts are shared with through Business Access. No new permission is asked for.",
      },
      {
        kind: "token",
        title: "A pasted refresh token",
        guidance: "Paste the app's ID and secret key with a refresh token granted to the app.",
      },
    ],
  },
  {
    provider: "pinterest-ads",
    name: "Pinterest Ads",
    models: [
      {
        kind: "agency-app",
        app: "pinterest",
        title: "One Pinterest app for every brand",
        guidance:
          "Add your Pinterest developer app under Integrations once, then sign in as a person each brand's ad accounts are shared with through Business Access.",
      },
      {
        kind: "token",
        title: "A pasted refresh token",
        guidance: "Paste the app's ID and secret key with a refresh token granted to the app.",
      },
    ],
  },
  {
    provider: "snapchat-ads",
    name: "Snapchat Ads",
    models: [
      {
        kind: "agency-app",
        app: "snapchat",
        title: "One Snapchat app for every brand",
        guidance:
          "Add your Snap Marketing API app under Integrations once, then sign in as a member of each brand's organization with a role on its ad accounts.",
      },
      {
        kind: "token",
        title: "A pasted refresh token",
        guidance: "Paste the app's client ID and secret with a refresh token granted to the app.",
      },
    ],
  },
  {
    provider: "reddit-ads",
    name: "Reddit Ads",
    models: [
      {
        kind: "agency-app",
        app: "reddit",
        title: "One Reddit app for every brand",
        guidance:
          "Add your Reddit Ads API app under Integrations once, then sign in as a Reddit user with access to each brand's ad accounts.",
      },
      {
        kind: "token",
        title: "A pasted refresh token",
        guidance: "Paste the app's client ID and secret with a refresh token granted to the app.",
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
          "Make an app with Public distribution in your Dev Dashboard and add it under Integrations once; each store installs it when someone signs in with the store's domain. It needs Shopify's App Store review, so it's worth it for many stores.",
      },
      {
        kind: "brand-app",
        app: "shopify",
        title: "A custom distribution app per store",
        guidance:
          "For a few stores: in your own Dev Dashboard, make an app with Custom distribution for each store, with no review, add each under Integrations, and sign in through it.",
      },
      {
        kind: "brand-app",
        app: "shopify",
        title: "An app in the store's own organization",
        guidance:
          "For a brand connecting its own store: an app made in the Dev Dashboard of the store's own organization. Paste its client ID and secret, or add it under Integrations and sign in.",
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
        kind: "agency-app",
        app: "klaviyo",
        title: "One Klaviyo app for every account",
        guidance:
          "Create an OAuth app in your agency's Klaviyo account and add it under Integrations once. Each brand's account installs it when someone with access to that account signs in, so one app connects them all.",
      },
      {
        kind: "key",
        title: "A private API key per account",
        guidance:
          "Make a read-only private API key in each brand's Klaviyo account and paste it. A key reaches one account.",
      },
    ],
  },
  {
    provider: "omnisend",
    name: "Omnisend",
    models: [
      {
        kind: "key",
        title: "An API key per brand",
        guidance:
          "Make an API key in each brand's Omnisend account with read access to campaigns, automations, reports and the brand, and paste it. A key reaches one brand.",
      },
    ],
  },
  {
    provider: "impact",
    name: "Impact.com",
    models: [
      {
        kind: "key",
        title: "An API token per account",
        guidance:
          "Make a read-only API access token in Impact, and paste its account SID and auth token. They reach one account.",
      },
    ],
  },
  {
    provider: "attentive",
    name: "Attentive",
    models: [
      {
        kind: "key",
        title: "The brand's SFTP login",
        guidance:
          "Ask Attentive to set up its SFTP data feeds for the brand, then paste the SFTP host, username, and password or private key it gives you. A login reaches one brand.",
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
          "Make a service key with the crm.objects.contacts.read, crm.objects.deals.read and crm.schemas.deals.read scopes in each brand's portal, plus content for marketing emails with Marketing Hub, and paste it.",
      },
      {
        kind: "token",
        title: "A private app's token",
        guidance: "A private app's access token in the portal, with the same scopes, works too.",
      },
    ],
  },
  {
    provider: "mailchimp",
    name: "Mailchimp",
    models: [
      {
        kind: "key",
        title: "An API key per account",
        guidance:
          "Make an API key in each brand's Mailchimp account and paste it. A key reaches one account, and Mailchimp has no read-only key: Backcast only ever reads with it.",
      },
    ],
  },
  {
    provider: "callrail",
    name: "CallRail",
    models: [
      {
        kind: "key",
        title: "A CallRail API key, pasted",
        guidance:
          "Make an API key in CallRail as a user who can see the brand's company (a reporting user limited to it is safest), and paste it. A key reaches every company its user can see; each brand's connection picks its company.",
      },
    ],
  },
  {
    provider: "recharge",
    name: "Recharge",
    models: [
      {
        kind: "token",
        title: "An API token per store",
        guidance:
          "Make an API token in each brand's Recharge admin with read access to Subscriptions, Orders and Store only, and paste it. A token reaches one store.",
      },
    ],
  },
  {
    provider: "skio",
    name: "Skio",
    models: [
      {
        kind: "token",
        title: "An API token per store",
        guidance:
          "Make an API token in each brand's Skio dashboard and paste it. A token reaches one store. Skio can't limit a token to reading, so it can change subscriptions: Backcast only ever reads with it.",
      },
    ],
  },
  {
    provider: "okendo",
    name: "Okendo",
    models: [
      {
        kind: "key",
        title: "A User ID and API key per store",
        guidance:
          "Copy the store's Okendo User ID and Merchant API key from the integration settings in the Okendo app, and paste them. They reach one store.",
      },
    ],
  },
  {
    provider: "judge-me",
    name: "Judge.me",
    models: [
      {
        kind: "token",
        title: "A private API token per shop",
        guidance:
          "Copy the shop's private API token from Judge.me's Settings, Integrations, View API token, and paste it with the shop's domain. A token reaches one shop.",
      },
    ],
  },
  {
    provider: "yotpo",
    name: "Yotpo",
    models: [
      {
        kind: "key",
        title: "A store ID and API secret per store",
        guidance:
          "Copy the store ID (app key) and API secret from Yotpo's store settings, and paste them. They reach one store.",
      },
    ],
  },
  {
    provider: "semrush",
    name: "Semrush",
    models: [
      {
        kind: "key",
        title: "Your Semrush API key, for every brand",
        guidance:
          "Copy the API key from Subscription info in your Semrush account, which needs a Business plan with API units, and paste it. One key reaches every domain; each brand's connection names its domain. Semrush bills API units for each read.",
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
    provider: "mntn",
    name: "MNTN",
    models: [
      {
        kind: "key",
        title: "An API key per advertiser",
        guidance:
          "Copy the Reporting API key from My Account, then API, in each brand's MNTN advertiser account, and paste it. A key reaches one advertiser.",
      },
    ],
  },
  {
    provider: "adroll",
    name: "AdRoll",
    models: [
      {
        kind: "agency-app",
        app: "adroll",
        title: "One AdRoll app for every brand",
        guidance:
          "Add your AdRoll developer app under Integrations once, then sign in as an AdRoll user who can reach each brand's advertisable.",
      },
      {
        kind: "token",
        title: "A pasted refresh token",
        guidance:
          "Paste the app's client ID and secret with a refresh token from a sign-in to the app.",
      },
    ],
  },
  {
    provider: "criteo",
    name: "Criteo",
    models: [
      {
        kind: "agency-app",
        app: "criteo",
        title: "One Criteo app for every brand",
        guidance:
          "Add your Criteo Partners Portal app under Integrations once, then sign in as a Criteo user each brand's advertiser has consented for.",
      },
      {
        kind: "token",
        title: "A pasted refresh token",
        guidance:
          "Paste the app's client ID and secret with a refresh token from a consent to the app.",
      },
    ],
  },
  {
    provider: "http",
    name: "HTTP request",
    models: [
      {
        kind: "link",
        title: "A request",
        guidance:
          "Name the API's https origin and its secrets (a token, a key, a user name and password, or a client ID and secret), then build the request, test it and map its fields.",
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

/**
 * A platform people ask for that Backcast can't connect yet, because its public API returns no
 * results to report, or its reporting API is open only to accounts the platform grants it to, with
 * its docs behind a partner login: the Integrations page lists it, saying so, with its issue to
 * follow.
 */
export interface PlatformWithoutApi {
  /** A slug, unique among the Integrations rows. */
  id: string;
  name: string;
  /** What a connector would read, for the row's line. */
  reads: string;
  /** Why it can't be connected yet, in a sentence. */
  why: string;
  /** Its GitHub issue in Backcast-HQ/backcast. */
  issue: number;
}

/** The platforms with no API Backcast can read results from yet. */
export const NO_API_YET: readonly PlatformWithoutApi[] = [
  {
    id: "awin",
    name: "Awin",
    reads: "affiliate transactions, commission and clicks by publisher",
    why: "Awin's public API docs don't show what its transactions return, so the publisher, sale amount, commission and currency can't be confirmed until a real account's response is recorded.",
    issue: 337,
  },
  {
    id: "postscript",
    name: "Postscript",
    reads: "SMS campaigns and automations",
    why: "Postscript's API manages subscribers and takes custom events in, but has no endpoint that returns a campaign's or automation's sends, clicks, orders or revenue.",
    issue: 331,
  },
  {
    id: "shopify-collabs",
    name: "Shopify Collabs",
    reads: "creator affiliate links, referred orders and commissions",
    why: "No Shopify API reads Collabs' creators, links, clicks, referred orders or commissions, and nothing documents that Collabs fills in an order's discount codes or attribution.",
    issue: 338,
  },
  {
    id: "stackadapt",
    name: "StackAdapt",
    reads: "programmatic native, display, video and CTV campaigns",
    why: "StackAdapt gives out API keys only on request through its account team, and its GraphQL reporting docs are behind a login, so there's no public reference to build a connector against.",
    issue: 352,
  },
  {
    id: "tatari",
    name: "Tatari",
    reads: "TV and streaming (CTV) spend, impressions and airings",
    why: "Tatari mentions a Reporting API, an S3 data feed and an MCP connector, but its developer portal publishes no endpoints, sign-in or file formats, and access to its platform needs Tatari's approval, so there's no public reference to build a connector against.",
    issue: 354,
  },
  {
    id: "the-trade-desk",
    name: "The Trade Desk",
    reads: "programmatic campaigns and ad groups",
    why: "The Trade Desk turns on API access only through a seat's account team, and its Platform API and MyReports docs are behind its partner portal login, so there's no public reference to build a connector against.",
    issue: 351,
  },
];

/** An issue's page on GitHub. */
export function issueUrl(issue: number): string {
  return `https://github.com/Backcast-HQ/backcast/issues/${issue}`;
}

/** Each connector's page on the docs site, under `content/docs`, without `.mdx`. */
export const DOCS_PAGES: Readonly<Record<string, string>> = {
  choozle: "connectors/choozle",
  criteo: "connectors/criteo",
  adroll: "connectors/adroll",
  csv: "connectors/csv",
  ga4: "connectors/ga4",
  "google-ads": "connectors/google-ads",
  gsc: "connectors/search-console",
  http: "connectors/http",
  hubspot: "connectors/hubspot",
  impact: "connectors/impact",
  mailchimp: "connectors/mailchimp",
  callrail: "connectors/callrail",
  recharge: "connectors/recharge",
  skio: "connectors/skio",
  semrush: "connectors/semrush",
  okendo: "connectors/okendo",
  omnisend: "connectors/omnisend",
  attentive: "connectors/attentive",
  "judge-me": "connectors/judge-me",
  yotpo: "connectors/yotpo",
  klaviyo: "connectors/klaviyo",
  "linkedin-ads": "connectors/linkedin-ads",
  "linkedin-pages": "connectors/linkedin-pages",
  "merchant-center": "connectors/merchant-center",
  "meta-ads": "connectors/meta-ads",
  "facebook-pages": "connectors/facebook-pages",
  instagram: "connectors/instagram",
  sheets: "connectors/google-sheets",
  shopify: "connectors/shopify",
  "tiktok-ads": "connectors/tiktok-ads",
  tiktok: "connectors/tiktok",
  "microsoft-ads": "connectors/microsoft-ads",
  mntn: "connectors/mntn",
  "amazon-ads": "connectors/amazon-ads",
  "pinterest-ads": "connectors/pinterest-ads",
  pinterest: "connectors/pinterest",
  "snapchat-ads": "connectors/snapchat-ads",
  "reddit-ads": "connectors/reddit-ads",
  youtube: "connectors/youtube",
};

/** Where the docs site is published. */
export const DOCS_SITE = "https://docs.backcasthq.com";

/** A connector's docs page, at the section on its ways in, or at another section. */
export function connectorDocsUrl(provider: string, section = "ways-to-connect"): string {
  const page = DOCS_PAGES[provider];
  return page ? `${DOCS_SITE}/${page}#${section}` : `${DOCS_SITE}/connectors`;
}

/** What a connector needs of its platform app, and where its docs say how to set it up. */
export function appNeeds(provider: string): (AppNeeds & { href: string }) | undefined {
  const needs = APP_MODELS.find((c) => c.provider === provider)?.needs;
  return needs && { ...needs, href: connectorDocsUrl(provider, needs.anchor) };
}
