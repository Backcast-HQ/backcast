// The platforms a person can connect from the app, and what each one asks for. The fields match
// each connector's credentialsSchema; the connector's own schema still checks what's pasted.
import { connector as ga4 } from "@backcast/connector-ga4";
import { connector as googleAds } from "@backcast/connector-google-ads";
import { connector as gsc } from "@backcast/connector-gsc";
import { connector as klaviyo } from "@backcast/connector-klaviyo";
import { connector as metaAds } from "@backcast/connector-meta-ads";
import { connector as sheets } from "@backcast/connector-sheets";
import { connector as shopify } from "@backcast/connector-shopify";
import type { ConnectorDefinition } from "@backcast/connectors-sdk";
import type { CredentialField, ProviderSetup } from "./connect.ts";

const as = (c: unknown) => c as ConnectorDefinition<unknown, unknown>;

const googleFields: CredentialField[] = [
  { name: "clientId", label: "OAuth client ID", secret: false },
  { name: "clientSecret", label: "OAuth client secret", secret: true },
  {
    name: "refreshToken",
    label: "Refresh token",
    secret: true,
    help: "Granted to that client with the openid scope and the platform's read-only scope.",
  },
];

/** A shop domain as people copy it: any case, with a scheme or a trailing slash. */
export function shopDomain(value: string): string {
  return value
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "");
}

const SETUPS: readonly ProviderSetup[] = [
  {
    id: "shopify",
    name: "Shopify",
    connector: as(shopify),
    pasteHelp:
      "In the store's admin, create a custom app with the read_orders and read_all_orders scopes, install it, and copy its Admin API access token.",
    fields: [
      {
        name: "shop",
        label: "Shop domain",
        secret: false,
        help: "Such as example.myshopify.com",
        normalize: shopDomain,
      },
      { name: "accessToken", label: "Admin API access token", secret: true },
    ],
    configFor: (a) => ({ shop: a.id }),
  },
  {
    id: "google-ads",
    name: "Google Ads",
    connector: as(googleAds),
    pasteHelp:
      "Use an OAuth client from a Google Cloud project with Google Ads API access, and a refresh token granted to it with the adwords scope.",
    fields: googleFields,
    refreshFirst: true,
    configFor: (a) => ({
      customerId: a.id,
      ...(a.parentId ? { loginCustomerId: a.parentId } : {}),
    }),
  },
  {
    id: "meta-ads",
    name: "Meta Ads",
    connector: as(metaAds),
    pasteHelp: "Use a system user token, or a long-lived user token, with the ads_read permission.",
    fields: [
      { name: "accessToken", label: "Access token", secret: true },
      {
        name: "appSecret",
        label: "App secret",
        secret: true,
        optional: true,
        help: "Only if your Meta app requires appsecret_proof.",
      },
    ],
    configFor: (a) => ({ adAccountId: a.id }),
  },
  {
    id: "ga4",
    name: "Google Analytics 4",
    connector: as(ga4),
    pasteHelp:
      "Use an OAuth client from your Google Cloud project and a refresh token granted to it with the analytics.readonly scope.",
    fields: googleFields,
    refreshFirst: true,
    configFor: (a) => ({ propertyId: a.id }),
  },
  {
    id: "gsc",
    name: "Google Search Console",
    connector: as(gsc),
    pasteHelp:
      "Use an OAuth client from your Google Cloud project and a refresh token granted to it with the webmasters.readonly scope.",
    fields: googleFields,
    refreshFirst: true,
    configFor: (a) => ({ siteUrl: a.id }),
  },
  {
    id: "sheets",
    name: "Google Sheets",
    connector: as(sheets),
    pasteHelp:
      "Use an OAuth client from your Google Cloud project and a refresh token granted to it with the spreadsheets.readonly scope. Then paste the sheet's link and choose what each column holds.",
    fields: googleFields,
    refreshFirst: true,
    source: "table",
    // A sheet is named by its link, not picked from a list.
    configFor: () => ({}),
  },
  {
    id: "klaviyo",
    name: "Klaviyo",
    connector: as(klaviyo),
    pasteHelp:
      "In Klaviyo, create a private API key with read-only access, and paste it here. It starts with pk_.",
    fields: [{ name: "apiKey", label: "Private API key", secret: true }],
    configFor: (a) => ({ accountId: a.id }),
  },
];

/** Every provider, in alphabetical order by name, as the connection picker lists them. */
export const PROVIDERS: readonly ProviderSetup[] = [...SETUPS].sort((a, b) =>
  a.name.localeCompare(b.name, "en"),
);

export function providerSetup(id: string): ProviderSetup | undefined {
  return PROVIDERS.find((p) => p.id === id);
}

/** The platforms the worker syncs: every one listed here. */
export const WORKER_PROVIDERS: ReadonlySet<string> = new Set(PROVIDERS.map((p) => p.id));

/**
 * Platforms whose rows the worker loads and keeps in raw, but that no report reads yet: custom
 * data has no warehouse table. The same set as the worker's RAW_ONLY.
 */
export const RAW_ONLY_PROVIDERS: ReadonlySet<string> = new Set(["sheets"]);
