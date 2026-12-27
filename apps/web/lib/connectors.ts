// The platforms a person can connect from the app, and what each one asks for. The fields match
// each connector's credentialsSchema; the connector's own schema still checks what's pasted.
import { connector as adroll } from "@backcast/connector-adroll";
import { connector as amazonAds } from "@backcast/connector-amazon-ads";
import { connector as attentive } from "@backcast/connector-attentive";
import { connector as callrail } from "@backcast/connector-callrail";
import { connector as choozle } from "@backcast/connector-choozle";
import { connector as criteo } from "@backcast/connector-criteo";
import { connector as csv } from "@backcast/connector-csv";
import { connector as facebookPages } from "@backcast/connector-facebook-pages";
import { connector as ga4 } from "@backcast/connector-ga4";
import { connector as googleAds } from "@backcast/connector-google-ads";
import { connector as gsc } from "@backcast/connector-gsc";
import { connector as http } from "@backcast/connector-http";
import { connector as hubspot } from "@backcast/connector-hubspot";
import { connector as impact } from "@backcast/connector-impact";
import { connector as instagram } from "@backcast/connector-instagram";
import { connector as judgeMe, normalizeShopDomain } from "@backcast/connector-judge-me";
import { connector as klaviyo } from "@backcast/connector-klaviyo";
import { connector as linkedinAds } from "@backcast/connector-linkedin-ads";
import { connector as linkedinPages } from "@backcast/connector-linkedin-pages";
import { connector as mailchimp } from "@backcast/connector-mailchimp";
import { connector as merchantCenter } from "@backcast/connector-merchant-center";
import { connector as metaAds } from "@backcast/connector-meta-ads";
import { connector as microsoftAds } from "@backcast/connector-microsoft-ads";
import { connector as mntn } from "@backcast/connector-mntn";
import { connector as okendo } from "@backcast/connector-okendo";
import { connector as omnisend } from "@backcast/connector-omnisend";
import { connector as pinterest } from "@backcast/connector-pinterest";
import { connector as pinterestAds } from "@backcast/connector-pinterest-ads";
import {
  checkedToken,
  connector as recharge,
  type Credentials as RechargeCredentials,
} from "@backcast/connector-recharge";
import { connector as skio } from "@backcast/connector-skio";
import { connector as redditAds } from "@backcast/connector-reddit-ads";
import { connector as semrush, normalizeDomain } from "@backcast/connector-semrush";
import { connector as snapchatAds } from "@backcast/connector-snapchat-ads";
import { connector as sheets } from "@backcast/connector-sheets";
import { connector as shopify } from "@backcast/connector-shopify";
import { connector as tiktok } from "@backcast/connector-tiktok";
import { connector as tiktokAds } from "@backcast/connector-tiktok-ads";
import { connector as yotpo } from "@backcast/connector-yotpo";
import { connector as youtube } from "@backcast/connector-youtube";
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

/** A file host as people paste it: a bare host, or any link on it. */
export function fileOrigin(value: string): string {
  try {
    return new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : `https://${value}`).origin;
  } catch {
    return value; // the connector's schema says what's wrong with it
  }
}

/**
 * A private key as a one-line field leaves it: its line breaks turned to spaces. The body goes
 * back on lines of 64 characters between its BEGIN and END lines, as key parsers read it. Anything
 * else is left for the connector's schema.
 */
export function privateKeyText(value: string): string {
  const pem = /^(-----BEGIN [A-Z0-9 ]+-----)([\s\S]*?)(-----END [A-Z0-9 ]+-----)$/.exec(value);
  if (!pem) return value;
  const [, begin = "", body = "", end = ""] = pem;
  const lines = body.replace(/\s+/g, "").match(/.{1,64}/g) ?? [];
  return [begin, ...lines, end, ""].join("\n");
}

/** A shop domain as people copy it: any case, with a scheme or a trailing slash. */
export function shopDomain(value: string): string {
  return value
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/(?<!\/)\/+$/, "");
}

const SETUPS: readonly ProviderSetup[] = [
  {
    id: "shopify",
    name: "Shopify",
    connector: as(shopify),
    pasteHelp:
      "In the Shopify Dev Dashboard of the store's own organization, create an app with the read_orders and read_all_orders scopes, release a version, install it on the store, and copy its client ID and secret from Settings. Backcast gets a new token from them every day.",
    fields: [
      {
        name: "shop",
        label: "Shop domain",
        secret: false,
        help: "Such as example.myshopify.com",
        normalize: shopDomain,
      },
      { name: "clientId", label: "Client ID", secret: false, choice: "main" },
      { name: "clientSecret", label: "Client secret", secret: true, choice: "main" },
      {
        name: "accessToken",
        label: "Admin API access token",
        secret: true,
        choice: "older",
        help: "From an app created in the store's admin before 2026, which shows it under API credentials.",
      },
    ],
    // A client ID and secret hold no token yet: Shopify's client credentials grant makes one.
    refreshFirst: (pasted) => pasted.clientSecret !== undefined,
    olderChoice: "I have a token from an older custom app",
    configFor: (a) => ({ shop: a.id }),
    emptyHelp:
      "A Shopify token belongs to one store. If the store isn't listed, the app may have been uninstalled: sign in or paste a new token.",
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
    emptyHelp:
      "Google Ads lists the accounts the signed-in Google user can open, directly or through a manager account. Add the user to the account, or to its manager, in Google Ads' Access and security, or type the customer ID.",
    typedId: {
      label: "Customer ID",
      help: "Ten digits, such as 123-456-7890, from the top of the Google Ads screen.",
      normalize: (v) => v.replace(/[\s-]/g, ""),
    },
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
    emptyHelp:
      "Meta lists the ad accounts the token's user or system user is assigned to. In Meta's Business Settings, assign them to the ad account (viewing performance is enough), or type the ad account ID.",
    typedId: {
      label: "Ad account ID",
      help: "Such as act_1234567890, or just its digits, from Ads Manager's account menu.",
      normalize: (v) => (/^\d+$/.test(v) ? `act_${v}` : v),
    },
  },
  {
    id: "facebook-pages",
    name: "Facebook Pages",
    connector: as(facebookPages),
    pasteHelp:
      "Use a long-lived user token with the pages_show_list, pages_read_engagement and read_insights permissions, from a person with a task on the Page. Backcast asks Meta for the Page's own token on each sync and never stores it.",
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
    configFor: (a) => ({ pageId: a.id }),
    emptyHelp:
      "Meta lists the Pages the signed-in person has a task on, directly or through a business portfolio. Give them a task on the Page in its settings or in Business Settings, or type the Page ID. A login made before Backcast asked for Page permissions needs a fresh sign-in.",
    typedId: {
      label: "Page ID",
      help: "All digits, from the Page's About section, under Page transparency.",
      normalize: (v) => v.replace(/\s/g, ""),
    },
  },
  {
    id: "instagram",
    name: "Instagram",
    connector: as(instagram),
    pasteHelp:
      "Use a long-lived user token with the pages_show_list, instagram_basic and instagram_manage_insights permissions, from a person with a task on the Facebook Page the Instagram professional account is linked to.",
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
    configFor: (a) => ({ accountId: a.id }),
    emptyHelp:
      "Meta lists the Instagram professional accounts linked to the Facebook Pages the signed-in person has a task on. Link the account to its Page in the Page's settings, switch it to a professional (business or creator) account, or sign in again to grant the Instagram permissions.",
  },
  {
    id: "tiktok",
    name: "TikTok",
    connector: as(tiktok),
    pasteHelp:
      "Use your TikTok app's ID and secret, and a refresh token from the account holder's authorization through it, with the TikTok Accounts scopes user.info.basic, user.info.username, user.info.stats, user.insights, user.account.type and video.list.",
    fields: [
      { name: "appId", label: "App ID", secret: false },
      { name: "appSecret", label: "App secret", secret: true },
      {
        name: "refreshToken",
        label: "Refresh token",
        secret: true,
        help: "From the account holder's sign-in through the app. It lasts a year.",
      },
    ],
    // A sign-in brings a day's access token; a pasted refresh token is traded for one first, and
    // the trade names the account.
    refreshFirst: (pasted) => !pasted.accessToken,
    configFor: (a) => ({ businessId: a.id }),
    pickHelp:
      "A TikTok sign-in is one account, its holder's own. TikTok gives 60 days of history, so the account's history in Backcast starts there and grows from today.",
    emptyHelp:
      "A TikTok login lists the one account its holder signed in with. Have the brand's account holder sign in through the app.",
  },
  {
    id: "tiktok-ads",
    name: "TikTok Ads",
    connector: as(tiktokAds),
    pasteHelp:
      "Use an access token from your TikTok for Business developer app's authorization, with the app's ID and secret, which listing the advertisers needs.",
    fields: [
      { name: "accessToken", label: "Access token", secret: true },
      { name: "appId", label: "App ID", secret: false },
      { name: "appSecret", label: "App secret", secret: true },
    ],
    configFor: (a) => ({ advertiserId: a.id }),
    emptyHelp:
      "TikTok lists the advertisers the signed-in TikTok user was given, directly or through a Business Center. In Business Center, assign the user to the ad account (Analyst is enough), or type the advertiser ID.",
    typedId: {
      label: "Advertiser ID",
      help: "The ad account's ID, a long number, from the account menu at the top of TikTok Ads Manager.",
      normalize: (v) => v.replace(/\s/g, ""),
    },
  },
  {
    id: "linkedin-ads",
    name: "LinkedIn Ads",
    connector: as(linkedinAds),
    pasteHelp:
      "Use your LinkedIn developer app's client ID and secret, and a refresh token granted to it with the r_ads, r_ads_reporting and r_basicprofile scopes.",
    fields: [
      { name: "clientId", label: "Client ID", secret: false },
      { name: "clientSecret", label: "Client secret", secret: true },
      {
        name: "refreshToken",
        label: "Refresh token",
        secret: true,
        help: "From the Developer Portal's OAuth token tool, or a sign-in through the app.",
      },
    ],
    refreshFirst: true,
    configFor: (a) => ({ adAccountId: a.id }),
    emptyHelp:
      "LinkedIn lists the ad accounts the signed-in member has a role on in Campaign Manager. In the account's settings under Manage access, give them a role (Viewer is enough), or type the ad account ID.",
    typedId: {
      label: "Ad account ID",
      help: "The number shown beside the account's name in Campaign Manager.",
      normalize: (v) => v.replace(/\s/g, ""),
    },
  },
  {
    id: "linkedin-pages",
    name: "LinkedIn Pages",
    connector: as(linkedinPages),
    pasteHelp:
      "Use the client ID and secret of your LinkedIn app with the Community Management API, and a refresh token granted to it by a super admin of the page, with the r_organization_social, rw_organization_admin and r_basicprofile scopes.",
    fields: [
      { name: "clientId", label: "Client ID", secret: false },
      { name: "clientSecret", label: "Client secret", secret: true },
      {
        name: "refreshToken",
        label: "Refresh token",
        secret: true,
        help: "From a sign-in through the app.",
      },
    ],
    refreshFirst: true,
    configFor: (a) => ({ organizationId: a.id }),
    emptyHelp:
      "LinkedIn lists the pages the signed-in member is a super admin of. Have a super admin give them that role under the page's Settings, then Manage admins, or type the page's organization ID.",
    typedId: {
      label: "Organization ID",
      help: "The number in the page's admin view address, linkedin.com/company/<number>/admin.",
      normalize: (v) => v.replace(/\s/g, ""),
    },
  },
  {
    id: "microsoft-ads",
    name: "Microsoft Advertising",
    connector: as(microsoftAds),
    pasteHelp:
      "Use your Microsoft app's client ID and secret, your Microsoft Advertising developer token, and a refresh token granted to the app with the msads.manage and offline_access scopes.",
    fields: [
      { name: "clientId", label: "Application (client) ID", secret: false },
      { name: "clientSecret", label: "Client secret", secret: true },
      {
        name: "developerToken",
        label: "Developer token",
        secret: true,
        help: "From the Microsoft Advertising Developer Portal, under Account.",
      },
      {
        name: "refreshToken",
        label: "Refresh token",
        secret: true,
        help: "From a sign-in through the app. Microsoft replaces it on every refresh, so Backcast keeps the newest.",
      },
    ],
    refreshFirst: true,
    configFor: (a) => ({ accountId: a.id, ...(a.parentId ? { customerId: a.parentId } : {}) }),
    emptyHelp:
      "Microsoft lists the accounts the signed-in user can open in Microsoft Advertising, directly or through a manager account. Under Settings → Account access, invite them to the account (Viewer is enough), or type the account ID.",
    zoneHelp:
      "In Microsoft Advertising, open Settings → Account settings and change the account's time zone.",
    typedId: {
      label: "Account ID",
      help: "The account's ID, digits only: the aid= value in Microsoft Advertising's address bar, not the account number.",
      normalize: (v) => v.replace(/\s/g, ""),
    },
  },
  {
    id: "amazon-ads",
    name: "Amazon Ads",
    connector: as(amazonAds),
    pasteHelp:
      "Use a Login with Amazon client approved for the Amazon Ads API, and a refresh token granted to it with the advertising::campaign_management and profile:user_id scopes.",
    fields: [
      { name: "clientId", label: "Client ID", secret: false },
      { name: "clientSecret", label: "Client secret", secret: true },
      { name: "refreshToken", label: "Refresh token", secret: true },
      {
        name: "region",
        label: "Region",
        secret: false,
        optional: true,
        help: "Where the refresh token was granted: NA (North America, the default), EU (Europe) or FE (Far East).",
        normalize: (v) => v.toUpperCase(),
      },
    ],
    refreshFirst: true,
    configFor: (a) => ({ profileId: a.id }),
    emptyHelp:
      "Amazon lists the advertiser profiles the signed-in Amazon user can open, one per marketplace, in every region. Invite the user to the advertising account (a View and edit or Analyst role is enough), or type the profile ID.",
    typedId: {
      label: "Profile ID",
      help: "The advertiser profile's ID, a long number, one per marketplace. Your Amazon Ads partner or the profiles API shows it.",
      normalize: (v) => v.replace(/\s/g, ""),
    },
  },
  {
    id: "pinterest",
    name: "Pinterest",
    connector: as(pinterest),
    pasteHelp:
      "Use the Pinterest app your workspace signs in to Pinterest Ads through: its ID and secret key, and a refresh token granted to it with the ads:read and user_accounts:read scopes.",
    fields: [
      { name: "clientId", label: "App ID", secret: false },
      { name: "clientSecret", label: "App secret key", secret: true },
      {
        name: "refreshToken",
        label: "Refresh token",
        secret: true,
        help: "From a sign-in through the app. It lasts 60 days and Backcast keeps it renewed.",
      },
    ],
    // A sign-in brings an access token; a pasted refresh token is traded for one first.
    refreshFirst: (pasted) => !pasted.accessToken,
    // A profile read through an ad account it owns keeps that ad account (ADR 0050).
    configFor: (a) => ({ profileId: a.id, ...(a.parentId ? { adAccountId: a.parentId } : {}) }),
    pickHelp:
      "Each business profile is listed once: the signed-in person's own, and the owner of each ad account they can read. Pinterest gives 90 days of history, so a profile's history in Backcast starts there and grows from today.",
    emptyHelp:
      "Pinterest lists the signed-in person's own profile if it's a business account, and the owner of each ad account shared with them through Business Access. Sign in as the business profile, or have one of its ad accounts shared with you.",
  },
  {
    id: "pinterest-ads",
    name: "Pinterest Ads",
    connector: as(pinterestAds),
    pasteHelp:
      "Use your Pinterest developer app's ID and secret key, and a refresh token granted to it with the ads:read and user_accounts:read scopes.",
    fields: [
      { name: "clientId", label: "App ID", secret: false },
      { name: "clientSecret", label: "App secret key", secret: true },
      {
        name: "refreshToken",
        label: "Refresh token",
        secret: true,
        help: "From a sign-in through the app. It lasts 60 days and Backcast keeps it renewed.",
      },
    ],
    // A sign-in brings an access token; a pasted refresh token is traded for one first.
    refreshFirst: (pasted) => !pasted.accessToken,
    configFor: (a) => ({ adAccountId: a.id }),
    emptyHelp:
      "Pinterest lists the ad accounts the signed-in person owns or was given through Business Access. In Business Manager, give them access to the ad account (Analyst is enough), or type the ad account ID.",
    typedId: {
      label: "Ad account ID",
      help: "The number in the ad account's Ads Manager address, or under its name in the account menu.",
      normalize: (v) => v.replace(/\s/g, ""),
    },
  },
  {
    id: "snapchat-ads",
    name: "Snapchat Ads",
    connector: as(snapchatAds),
    pasteHelp:
      "Use your Snap Marketing API app's client ID and secret, and a refresh token granted to it with the snapchat-marketing-api scope.",
    fields: [
      { name: "clientId", label: "OAuth client ID", secret: false },
      { name: "clientSecret", label: "OAuth client secret", secret: true },
      {
        name: "refreshToken",
        label: "Refresh token",
        secret: true,
        help: "From a sign-in through the app. Backcast trades it for an hour-long access token as needed.",
      },
    ],
    // A sign-in brings an access token; a pasted refresh token is traded for one first.
    refreshFirst: (pasted) => !pasted.accessToken,
    configFor: (a) => ({ adAccountId: a.id }),
    emptyHelp:
      "Snapchat lists the ad accounts in every organization the signed-in person is a member of. In Business Manager, give them a role on the ad account, or type the ad account ID.",
    typedId: {
      label: "Ad account ID",
      help: "The ID under the ad account's name in Ads Manager, in the form 8adc3db7-8148-4fbf-999c-8d2266369d74.",
      normalize: (v) => v.trim().toLowerCase(),
    },
  },
  {
    id: "reddit-ads",
    name: "Reddit Ads",
    connector: as(redditAds),
    pasteHelp:
      "Use your Reddit Ads API app's App ID and secret, and a refresh token granted to it with the adsread scope.",
    fields: [
      { name: "clientId", label: "App ID", secret: false },
      { name: "clientSecret", label: "Secret", secret: true },
      {
        name: "refreshToken",
        label: "Refresh token",
        secret: true,
        help: "From a permanent sign-in through the app. Backcast trades it for an access token as needed.",
      },
    ],
    // A sign-in brings an access token; a pasted refresh token is traded for one first.
    refreshFirst: (pasted) => !pasted.accessToken,
    configFor: (a) => ({ adAccountId: a.id }),
    emptyHelp:
      "Reddit lists the ad accounts in every business the signed-in person belongs to. In Ads Manager, give them access to the ad account, or type the ad account ID.",
    typedId: {
      label: "Ad account ID",
      help: "The ID Reddit Ads Manager shows for the ad account, such as a2_abc123.",
      normalize: (v) => v.trim(),
    },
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
    zoneHelp:
      "A property's time zone can be changed in Google Analytics, in Admin, Property details. Days from then on count in the new zone; earlier ones keep the old.",
    emptyHelp:
      "Google Analytics lists the GA4 properties the signed-in Google user has at least the Viewer role on; Universal Analytics properties are never listed. If the Google Analytics Admin API is off in the OAuth client's Cloud project, nothing is listed: turn it on, or type the property ID.",
    typedId: {
      label: "Property ID",
      help: "The number in Admin, Property details, such as 123456789.",
      normalize: (v) => v.replace(/^properties\//, ""),
    },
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
    emptyHelp:
      "Search Console lists the properties the signed-in Google user is an owner or user of. Add the user in the property's Settings, Users and permissions, or type the property.",
    typedId: {
      label: "Property",
      help: "As Search Console names it: sc-domain:example.com for a domain property, or a URL prefix such as https://www.example.com/.",
    },
  },
  {
    id: "merchant-center",
    name: "Google Merchant Center",
    connector: as(merchantCenter),
    pasteHelp:
      "Use an OAuth client from your Google Cloud project and a refresh token granted to it with the content scope. Register the project with the Merchant API once first, or every call is refused.",
    fields: googleFields,
    refreshFirst: true,
    configFor: (a) => ({ accountId: a.id }),
    emptyHelp:
      "Merchant Center lists the accounts the signed-in Google user can open, and an advanced account's sub-accounts in its place. Add the user in Merchant Center's Settings, People and access, with Performance and insights access, or type the account ID.",
    typedId: {
      label: "Merchant Center ID",
      help: "The number at the top of Merchant Center, beside the account name, such as 123456789.",
      normalize: (v) => v.replace(/^accounts\//, "").replace(/[\s-]/g, ""),
    },
  },
  {
    id: "youtube",
    name: "YouTube",
    connector: as(youtube),
    pasteHelp:
      "Use an OAuth client from your Google Cloud project and a refresh token granted to it with the youtube.readonly and yt-analytics.readonly scopes, signed in as the channel (pick its Brand Account at Google's consent screen).",
    fields: googleFields,
    refreshFirst: true,
    configFor: (a) => ({ channelId: a.id }),
    emptyHelp:
      "YouTube lists the channel the signed-in Google account owns. A channel on a Brand Account is picked at Google's consent screen: sign in again and choose it there.",
    typedId: {
      label: "Channel ID",
      help: "Starts with UC, from YouTube Studio's Settings, Channel, Advanced settings, or the channel's youtube.com/channel/ link.",
      normalize: (v) => v.replace(/^.*\/channel\//, "").replace(/[/?#].*$/, ""),
    },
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
    emptyHelp: "A sheet is connected by pasting its link, not picked from a list.",
  },
  {
    id: "csv",
    name: "CSV file",
    connector: as(csv),
    pasteHelp:
      "A CSV file at an https link, such as a report your tools export on a schedule. Leave both fields blank for public files. Then paste the file's link and choose what each column holds.",
    fields: [
      {
        name: "authorization",
        label: "Authorization header",
        secret: true,
        optional: true,
        requiredWith: "origin",
        help: "For files behind a login: the whole value, such as Bearer followed by a token. Never put a token in the link: everyone who sees the connection sees its link.",
      },
      {
        name: "origin",
        label: "File host",
        secret: false,
        optional: true,
        requiredWith: "authorization",
        help: "With a header: the https address the files are on, such as https://reports.example.com. The header is only ever sent there.",
        normalize: fileOrigin,
      },
    ],
    loginLabel: (pasted) =>
      pasted.origin
        ? `CSV files on ${pasted.origin.replace(/^https:\/\//, "")}`
        : "Public CSV files",
    source: "table",
    // A file is named by its link, not picked from a list.
    configFor: () => ({}),
    emptyHelp: "A file is connected by pasting its link, not picked from a list.",
  },
  {
    id: "http",
    name: "HTTP request",
    connector: as(http),
    pasteHelp:
      "Any JSON API that reports daily numbers, such as a call-tracking service, a review site or your own. Name the https origin the API is on and how it signs in; the secrets are stored encrypted and only ever sent there. Then build the request, test it and choose what each field holds.",
    // Its own form: named secrets and the origin they go to (components/http-login-form.tsx).
    fields: [],
    // Named after its API's host, never a secret.
    loginLabel: (pasted) =>
      typeof pasted.origin === "string" && pasted.origin
        ? `HTTP API at ${pasted.origin.replace(/^https:\/\//, "")}`
        : "Public HTTP APIs",
    source: "request",
    // A request is built in the wizard, not picked from a list.
    configFor: () => ({}),
    emptyHelp: "A request is built and tested in the wizard, not picked from a list.",
  },
  {
    id: "choozle",
    name: "Choozle",
    connector: as(choozle),
    pasteHelp:
      "Use a Choozle API profile: its email, and the secret key Choozle support sends for it. An organization or advertiser admin creates the profile in Choozle.",
    fields: [
      { name: "email", label: "API profile email", secret: false },
      {
        name: "apiKey",
        label: "Secret key",
        secret: true,
        help: "Never sent to Choozle: each sync signs a request with it instead.",
      },
    ],
    // The API profile's email names the login: one profile often reaches many accounts.
    loginLabel: (pasted) => `Choozle (${(pasted.email ?? "").trim()})`,
    configFor: (a) => ({ accountId: a.id }),
    emptyHelp:
      "Choozle lists the accounts the API profile was created for. Ask an organization or advertiser admin to add the profile to the account, then try again.",
  },
  {
    id: "adroll",
    name: "AdRoll",
    connector: as(adroll),
    pasteHelp:
      "Use your AdRoll app's client ID and secret, and a refresh token from a person's sign-in to the app.",
    fields: [
      { name: "clientId", label: "Client ID", secret: false },
      { name: "clientSecret", label: "Client secret", secret: true },
      {
        name: "refreshToken",
        label: "Refresh token",
        secret: true,
        help: "From a sign-in through the app; it lasts a year and is used once. Backcast trades it for an access token and keeps each new one AdRoll sends.",
      },
    ],
    // A sign-in brings an access token; a pasted refresh token is traded for one first.
    refreshFirst: (pasted) => !pasted.accessToken,
    configFor: (a) => ({ advertisableId: a.id }),
    // AdRoll reports UTC days (no zone help: there's no zone to change).
    emptyHelp:
      "AdRoll lists the advertisables the signed-in person can reach. Sign in again as someone with access to the brand's advertisable, or type its EID.",
    typedId: {
      label: "Advertisable EID",
      help: "The EID AdRoll shows for the advertisable in its URLs and settings, a string of letters and numbers.",
      normalize: (v) => v.trim(),
    },
  },
  {
    id: "criteo",
    name: "Criteo",
    connector: as(criteo),
    pasteHelp:
      "Use your Criteo app's client ID and secret, and a refresh token from a person's consent to the app.",
    fields: [
      { name: "clientId", label: "Client ID", secret: false },
      { name: "clientSecret", label: "Client secret", secret: true },
      {
        name: "refreshToken",
        label: "Refresh token",
        secret: true,
        help: "From a consent through the app; it lasts 6 months. Backcast trades it for an access token as needed.",
      },
    ],
    // A sign-in brings an access token; a pasted refresh token is traded for one first.
    refreshFirst: (pasted) => !pasted.accessToken,
    // Criteo reports in any zone and currency it's asked for: the brand's.
    brandZone: true,
    brandCurrency: true,
    configFor: (a) => ({ advertiserId: a.id }),
    emptyHelp:
      "Criteo lists the advertisers the person consented for when signing in. Sign in again as someone with access to the brand's advertiser, or type its ID.",
    typedId: {
      label: "Advertiser ID",
      help: "The numeric ID Criteo's Commerce Growth shows for the advertiser, such as 12345.",
      normalize: (v) => v.trim(),
    },
  },
  {
    id: "mntn",
    name: "MNTN",
    connector: as(mntn),
    pasteHelp:
      "In MNTN, open My Account, then API, and copy the advertiser's Reporting API key. Paste it here.",
    fields: [{ name: "apiKey", label: "Reporting API key", secret: true }],
    configFor: (a) => ({ advertiserId: a.id }),
    emptyHelp:
      "An MNTN API key belongs to one advertiser. If none is listed, the key may have been reset in MNTN: copy the current one and paste it.",
  },
  {
    id: "klaviyo",
    name: "Klaviyo",
    connector: as(klaviyo),
    pasteHelp:
      "In Klaviyo, create a private API key with read-only access, and paste it here. It starts with pk_.",
    fields: [{ name: "apiKey", label: "Private API key", secret: true }],
    configFor: (a) => ({ accountId: a.id }),
    // Chosen under Conversion metric, and kept when a new key connects the account again.
    keepConfig: ["conversionMetricId"],
    emptyHelp:
      "A Klaviyo key belongs to one account. If none is listed, the key may have been deleted in Klaviyo: paste a new one.",
  },
  {
    id: "omnisend",
    name: "Omnisend",
    connector: as(omnisend),
    pasteHelp:
      "In the brand's Omnisend account, open Store settings, then API keys, and create a key with read access to campaigns, automations, reports and the brand, and nothing else. Paste it here.",
    fields: [{ name: "apiKey", label: "API key", secret: true }],
    configFor: (a) => ({ brandId: a.id }),
    // Omnisend's reports count days in any zone they're asked in: the brand's.
    brandZone: true,
    emptyHelp:
      "An Omnisend API key belongs to one brand. If none is listed, the key may have been deleted in Omnisend: make a new one and paste it.",
  },
  {
    id: "attentive",
    name: "Attentive",
    connector: as(attentive),
    pasteHelp:
      "Ask the brand's Attentive Customer Success Manager to set up the General Events and Conversions data feeds on an SFTP account, then paste the SFTP host, username, and password or private key Attentive gives you.",
    fields: [
      {
        name: "host",
        label: "SFTP host",
        secret: false,
        help: "As Attentive gives it, with :port after it if the port isn't 22.",
        normalize: (v) => v.replace(/^sftp:\/\//i, "").replace(/(?<!\/)\/+$/, ""),
      },
      { name: "username", label: "Username", secret: false },
      {
        name: "password",
        label: "Password",
        secret: true,
        optional: true,
        help: "Leave blank if the account signs in with a key instead.",
      },
      {
        name: "privateKey",
        label: "Private key",
        secret: true,
        optional: true,
        help: "For an account set up with your public key: paste the whole private key, BEGIN and END lines included.",
        normalize: privateKeyText,
      },
      {
        name: "hostKey",
        label: "Host key fingerprint",
        secret: false,
        optional: true,
        help: "Optional: the server's key as ssh-keygen -l prints it, starting SHA256:. Backcast then refuses any other server.",
      },
    ],
    configFor: (a) => ({ account: a.id }),
    // Each event carries its instant, counted on the brand's days; order values take the brand's
    // currency, as the feed names none (ADR 0055).
    brandZone: true,
    brandCurrency: true,
    pickHelp:
      "An SFTP login is one brand's Attentive account. Attentive keeps each night's files for 30 days, so history starts there and grows from today. Order values are counted in the brand's reporting currency.",
    emptyHelp:
      "An Attentive SFTP login belongs to one brand. If none is listed, check the host and login with Attentive and paste them again.",
  },
  {
    id: "hubspot",
    name: "HubSpot",
    connector: as(hubspot),
    pasteHelp:
      "In the brand's HubSpot portal, go to Development, then Keys, then Service keys, and create a key with the scopes crm.objects.contacts.read, crm.objects.deals.read and crm.schemas.deals.read, plus content to read marketing emails if the portal has Marketing Hub. A private app's access token with the same scopes works too. Paste it here. It starts with pat-.",
    fields: [{ name: "accessToken", label: "Service key or private app token", secret: true }],
    configFor: (a) => ({ portalId: a.id }),
    // Contacts and deals are counted on the brand's reporting days (ADR 0022).
    brandZone: true,
    emptyHelp:
      "A service key or private app token belongs to one HubSpot portal. If none is listed, it may have been deleted or rotated: make a new one and paste it.",
  },
  {
    id: "mailchimp",
    name: "Mailchimp",
    connector: as(mailchimp),
    pasteHelp:
      "In the brand's Mailchimp account, open your profile, then Extras, then API keys, and create a key. It ends in a dash and the account's data center, such as -us21. Mailchimp has no read-only key, so a key can do anything in the account: Backcast only ever reads campaign reports with it.",
    fields: [{ name: "apiKey", label: "API key", secret: true }],
    configFor: (a) => ({ accountId: a.id }),
    // Campaigns count on the brand's reporting days, and rows with no orders carry the brand's
    // currency: an account with no connected store has none (ADR 0026, amended at build).
    brandZone: true,
    brandCurrency: true,
    emptyHelp:
      "A Mailchimp API key belongs to one account. If none is listed, the key may have been deleted in Mailchimp: make a new one and paste it.",
  },
  {
    id: "callrail",
    name: "CallRail",
    connector: as(callrail),
    pasteHelp:
      "In CallRail, open Settings, then Integrations, then API Keys, and create an API V3 key as a user who can see the brand's company: a Reporting user limited to it is safest, since a key reaches everything its user can see. Paste it here.",
    fields: [{ name: "apiKey", label: "API key", secret: true }],
    configFor: (a) => ({ accountId: a.parentId, companyId: a.id }),
    // Calls count on the brand's reporting days, and values typed on calls take the brand's
    // currency, as CallRail gives them none (ADR 0049).
    brandZone: true,
    brandCurrency: true,
    pickHelp:
      "Each company is one brand's calls and form submissions. Pick the brand's company. Its values are counted in the brand's reporting currency.",
    emptyHelp:
      "The key's user can see no CallRail company. Make a key as a user who can see the brand's company, or ask a CallRail admin to give this user access.",
  },
  {
    id: "recharge",
    name: "Recharge",
    connector: as(recharge),
    pasteHelp:
      "In the store's Recharge admin, open Tools and apps, then API tokens, and create a token with read access to Subscriptions, Orders (which covers charges) and Store, and no other access. Choose no expiry, or note the date to make a new one before it. Paste it here.",
    fields: [{ name: "apiToken", label: "API token", secret: true }],
    configFor: (a) => ({ storeId: a.id }),
    // Subscriptions and charges are counted on the brand's reporting days (ADR 0048).
    brandZone: true,
    emptyHelp:
      "A Recharge API token belongs to one store. If none is listed, the token may have been deleted or expired: make a new one and paste it.",
    // Its tokens can expire, from an hour to 90 days after they're made, and can't be refreshed.
    tokenExpiry: async (ctx) =>
      (await checkedToken({ ...ctx, credentials: ctx.credentials as RechargeCredentials }))
        .expiresAt,
  },
  {
    id: "skio",
    name: "Skio",
    connector: as(skio),
    pasteHelp:
      "In the store's Skio dashboard, open API & Integrations, then API, name a token and select Generate API key, then copy it: Skio shows it only once. Skio can't make a read-only token, so this one can change subscriptions. Backcast only ever reads with it, and stores it encrypted. Paste it here.",
    fields: [{ name: "apiToken", label: "API token", secret: true }],
    configFor: (a) => ({ siteId: a.id }),
    // Subscriptions are counted on the brand's reporting days (ADR 0057).
    brandZone: true,
    emptyHelp:
      "A Skio API token belongs to one store, which Skio names through its subscriptions or products. If none is listed, the token may have been deleted, or the store has no products in Skio yet.",
  },
  {
    id: "semrush",
    name: "Semrush",
    connector: as(semrush),
    pasteHelp:
      "In Semrush, open Subscription info, then API units, and copy the API key. It needs a Business plan with API units bought on top. Backcast reads the key's unit balance for free, then lists the domains of your Semrush projects, which costs 100 API units.",
    fields: [{ name: "apiKey", label: "API key", secret: true }],
    configFor: (a) => ({ domain: a.id, market: "us" }),
    // Picked under SEO settings, and kept when a new key connects the domain again.
    keepConfig: ["market"],
    // Every SEO connection reads the competitors saved on the brand (ADR 0022, settled answer 6).
    brandCompetitors: true,
    pickHelp:
      "Semrush bills API units for every read. Each week Backcast reads about 100 units for each domain (the brand's and each competitor's), plus 100 units for each keyword the domain's Position Tracking campaigns track, and about 650 units for each domain once for its history. SEO settings shows the estimate once it's connected.",
    emptyHelp:
      "The key's account has no Semrush projects, or the key can't list them. Type the brand's domain instead: domain figures and backlinks need no project, and rankings need a Position Tracking campaign for the domain.",
    typedId: {
      label: "Domain",
      help: "The brand's website domain, such as example.com.",
      normalize: (v) => normalizeDomain(v) ?? v,
    },
  },
  {
    id: "okendo",
    name: "Okendo",
    connector: as(okendo),
    pasteHelp:
      "In the Okendo app, open Settings, then Integrations, and copy the store's Okendo User ID and its Merchant API key. Okendo may have to turn on Merchant API access for the store first: ask Okendo support if connecting is refused. Backcast only reads reviews, and counts them without keeping any reviewer's details or words.",
    fields: [
      { name: "userId", label: "Okendo User ID", secret: false, normalize: (v) => v.trim() },
      { name: "apiKey", label: "Merchant API key", secret: true },
    ],
    configFor: (a) => ({ storeId: a.id }),
    // Reviews are counted on the brand's reporting days (ADR 0047).
    brandZone: true,
    emptyHelp:
      "An Okendo User ID and key reach one store. If none is listed, copy them again from the Okendo app's integration settings.",
  },
  {
    id: "judge-me",
    name: "Judge.me",
    connector: as(judgeMe),
    pasteHelp:
      "In the Judge.me admin, open Settings, then Integrations, select View API token and copy the private token. Type the shop's domain beside it. Backcast only reads reviews, and counts them without keeping any reviewer's details or words.",
    fields: [
      {
        name: "shopDomain",
        label: "Shop domain",
        secret: false,
        help: "Such as example.myshopify.com",
        normalize: normalizeShopDomain,
      },
      { name: "apiToken", label: "Private API token", secret: true },
    ],
    configFor: (a) => ({ shopDomain: a.id }),
    // Reviews are counted on the brand's reporting days (ADR 0047).
    brandZone: true,
    emptyHelp:
      "A Judge.me private token reaches one shop. If none is listed, check the shop domain is the myshopify.com one and copy the token again.",
  },
  {
    id: "impact",
    name: "Impact.com",
    connector: as(impact),
    pasteHelp:
      "In Impact, open Settings, then API under Technical, and create an access token with read access to actions and programs, and nothing else. Open the token's API credentials and copy the account SID and auth token. Backcast only reads actions, and counts them without keeping any order or customer details.",
    fields: [
      { name: "accountSid", label: "Account SID", secret: false, normalize: (v) => v.trim() },
      { name: "authToken", label: "Auth token", secret: true },
    ],
    configFor: (a) => ({ accountSid: a.id }),
    // Actions are counted on the brand's reporting days (ADR 0056, 0028).
    brandZone: true,
    emptyHelp:
      "An Impact account SID and auth token reach one account. If none is listed, copy both again from the token's API credentials in Impact.",
  },
  {
    id: "yotpo",
    name: "Yotpo",
    connector: as(yotpo),
    pasteHelp:
      "In Yotpo, select the profile icon, then Store settings, and copy the app key (the store ID) and the API secret. Only a Yotpo account admin can see the secret. Backcast only reads reviews, and counts them without keeping any reviewer's details or words.",
    fields: [
      { name: "storeId", label: "Store ID", secret: false, normalize: (v) => v.trim() },
      { name: "secret", label: "API secret", secret: true },
    ],
    configFor: (a) => ({ storeId: a.id }),
    // Reviews are counted on the brand's reporting days (ADR 0047).
    brandZone: true,
    emptyHelp:
      "A Yotpo store ID and secret reach one store. If none is listed, copy both again from Yotpo's store settings.",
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
 * Platforms whose data is custom (ADR 0015): each number column is a `custom.` metric the query
 * API reads, which dashboards can't pick yet.
 */
export const CUSTOM_DATA_PROVIDERS: ReadonlySet<string> = new Set(["csv", "http", "sheets"]);
