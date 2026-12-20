// The Apps settings forms' rules and words: who may use them, what they accept, and what each kind
// of app is called. No database here, so the browser's form can share them.
import type { MembershipRole, PlatformAppKind } from "@backcast/db";
import { z } from "zod";
import { APP_MODELS } from "./app-models.ts";

/** Owners and admins add and remove apps; members see the list. Checked again on the server. */
export function canManageApps(role: MembershipRole): boolean {
  return role === "owner" || role === "admin";
}

export interface AppKindCopy {
  /** The platform card's heading and line, and the thing added. */
  title: string;
  description: string;
  noun: string;
  /** The public id's label. */
  clientIdLabel: string;
  secretLabel: string;
  help: string;
  /** A page to read more, linked after the help. */
  helpLink?: { href: string; label: string };
  /**
   * A second secret the platform needs beside the client secret (Microsoft's developer token),
   * sealed with it: its label and where to find it.
   */
  token?: { label: string; help: string };
}

export const APP_KINDS: Readonly<Record<PlatformAppKind, AppKindCopy>> = {
  google: {
    title: "Google",
    description: "OAuth clients people sign in to Google through.",
    noun: "Google client",
    clientIdLabel: "Client ID",
    secretLabel: "Client secret",
    help: "From Google Cloud console → APIs & Services → Credentials: an OAuth client ID of type Web application. For Google Ads, no developer token: access belongs to the client's Cloud project, which needs Explorer, Basic or Standard access to read real accounts (Test reads only test accounts). For Merchant Center, the project is registered with the Merchant API once.",
    helpLink: {
      href: "https://developers.google.com/google-ads/api/docs/api-policy/access-levels",
      label: "Google Ads API access levels",
    },
  },
  shopify: {
    title: "Shopify",
    description: "Apps stores install, so people connect a store by signing in.",
    noun: "Shopify app",
    clientIdLabel: "Client ID",
    secretLabel: "Client secret",
    help: "From the app's settings in the Shopify Partner Dashboard or Dev Dashboard. A public app can serve every brand; a custom app serves the one store it was made for.",
  },
  meta: {
    title: "Meta",
    description: "Apps people sign in to Facebook through to connect ad accounts.",
    noun: "Meta app",
    clientIdLabel: "App ID",
    secretLabel: "App secret",
    help: "From the app's Settings → Basic in Meta for Developers, with Facebook Login for Business and the Marketing API added.",
  },
  tiktok: {
    title: "TikTok",
    description:
      "Developer apps people sign in to TikTok through: advertisers for TikTok Ads, and an account holder's own account for TikTok.",
    noun: "TikTok app",
    clientIdLabel: "App ID",
    secretLabel: "Secret",
    help: "From the app's page under My Apps in TikTok API for Business. For TikTok Ads, give the app the Ad Account Management and Reporting permissions, read only. For TikTok, also turn on the TikTok Accounts permission and allow the account holder redirect URL below.",
  },
  linkedin: {
    title: "LinkedIn",
    description:
      "Developer apps people sign in to LinkedIn through to connect ad accounts and company pages.",
    noun: "LinkedIn app",
    clientIdLabel: "Client ID",
    secretLabel: "Client secret",
    help: "From the app's Auth tab in the LinkedIn Developer Portal. For LinkedIn Ads, the app needs the Advertising API product. For LinkedIn Pages, add a separate app with the Community Management API, which LinkedIn allows only alone on an app.",
  },
  pinterest: {
    title: "Pinterest",
    description:
      "Developer apps people sign in to Pinterest through to connect ad accounts and business profiles.",
    noun: "Pinterest app",
    clientIdLabel: "App ID",
    secretLabel: "App secret key",
    help: "From the app's page under My apps at developers.pinterest.com. The app needs Standard access, which the ads:read scope asks for, and this server's callback URL among its redirect URIs.",
  },
  snapchat: {
    title: "Snapchat",
    description: "Marketing API apps people sign in to Snapchat through to connect ad accounts.",
    noun: "Snapchat app",
    clientIdLabel: "OAuth client ID",
    secretLabel: "OAuth client secret",
    help: "From Business Details in Snap's Business Manager, where an Organization Admin creates the OAuth app. Snap shows the secret once. Put this server's callback URL in the app's redirect URI.",
  },
  reddit: {
    title: "Reddit",
    description: "Reddit Ads API apps people sign in to Reddit through to connect ad accounts.",
    noun: "Reddit app",
    clientIdLabel: "App ID",
    secretLabel: "Secret",
    help: "From Developer Applications in Reddit Ads Manager's business settings, where a business admin with a verified Reddit account creates the app. Put this server's callback URL in the app's redirect URI.",
  },
  amazon: {
    title: "Amazon",
    description:
      "Login with Amazon clients, approved for the Amazon Ads API, that people sign in to Amazon through to connect advertiser profiles.",
    noun: "Amazon app",
    clientIdLabel: "Client ID",
    secretLabel: "Client secret",
    help: "From the Login with Amazon security profile that Amazon approved for the Ads API, under Web Settings at developer.amazon.com. Add this server's callback URL to its Allowed Return URLs.",
    helpLink: {
      href: "https://advertising.amazon.com/API/docs/en-us/guides/onboarding/overview",
      label: "Onboarding to the Amazon Ads API",
    },
  },
  adroll: {
    title: "AdRoll",
    description: "AdRoll developer apps people sign in to AdRoll through to connect advertisables.",
    noun: "AdRoll app",
    clientIdLabel: "Client ID",
    secretLabel: "Client secret",
    help: "From the NextRoll developer portal (developers.nextroll.com), where you create an app for the AdRoll API. Put this server's callback URL in the app's redirect URIs.",
  },
  criteo: {
    title: "Criteo",
    description:
      "Criteo Partners Portal apps people sign in to Criteo through to connect advertisers.",
    noun: "Criteo app",
    clientIdLabel: "Client ID",
    secretLabel: "Client secret",
    help: "From My apps in the Criteo Partners Portal, where you create a Marketing Solutions app with Analytics read access. Criteo shows the secret once. Put this server's callback URL in the app's redirect URIs.",
  },
  klaviyo: {
    title: "Klaviyo",
    description:
      "OAuth apps each brand's Klaviyo account installs when someone signs in, so one app connects every account.",
    noun: "Klaviyo app",
    clientIdLabel: "Client ID",
    secretLabel: "Client secret",
    help: "At klaviyo.com/manage-apps, in your agency's own Klaviyo account: create an app with the accounts:read, campaigns:read, flows:read and metrics:read scopes, and copy its client ID and secret.",
  },
  microsoft: {
    title: "Microsoft",
    description:
      "Apps people sign in to Microsoft through to connect Microsoft Advertising accounts.",
    noun: "Microsoft app",
    clientIdLabel: "Application (client) ID",
    secretLabel: "Client secret",
    help: "From the app's registration in the Microsoft Entra admin center (App registrations), for accounts in any organizational directory and personal Microsoft accounts, with a Web redirect URI and a client secret. Microsoft Advertising also needs a developer token.",
    helpLink: {
      href: "https://learn.microsoft.com/en-us/advertising/guides/get-started",
      label: "Get started with the Microsoft Advertising API",
    },
    token: {
      label: "Developer token",
      help: "From the Microsoft Advertising Developer Portal, under Account, signed in as a Super Admin of your agency's Microsoft Advertising account.",
    },
  },
};

/** What a Microsoft app's sealed secret holds: its client secret and developer token. */
export interface MicrosoftAppSecret {
  clientSecret: string;
  developerToken: string;
}

/** The one string a Microsoft app's two secrets are sealed as. */
export function microsoftAppSecret(secret: MicrosoftAppSecret): string {
  return JSON.stringify({
    clientSecret: secret.clientSecret,
    developerToken: secret.developerToken,
  });
}

/** A Microsoft app's opened secret, or null when it isn't one `microsoftAppSecret` made. */
export function readMicrosoftAppSecret(sealed: string): MicrosoftAppSecret | null {
  try {
    const parsed = z
      .object({ clientSecret: z.string().min(1), developerToken: z.string().min(1) })
      .safeParse(JSON.parse(sealed));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * The kinds the Apps page offers, in order. Google Ads has none of its own: it signs in through a
 * Google client, whose Cloud project's access level sets what it can read.
 */
export const KIND_ORDER: readonly PlatformAppKind[] = [
  "google",
  "meta",
  "shopify",
  "tiktok",
  "linkedin",
  "pinterest",
  "snapchat",
  "reddit",
  "amazon",
  "criteo",
  "adroll",
  "klaviyo",
  "microsoft",
];

const text = (label: string, max: number) =>
  z
    .string(`Enter the ${label}.`)
    .trim()
    .min(1, `Enter the ${label}.`)
    .max(max, `Keep the ${label} to ${max} characters.`);

export const NewAppForm = z
  .object({
    slug: z.string().min(1).max(200),
    kind: z.enum([
      "google",
      "shopify",
      "meta",
      "tiktok",
      "linkedin",
      "pinterest",
      "snapchat",
      "reddit",
      "amazon",
      "criteo",
      "adroll",
      "klaviyo",
      "microsoft",
    ]),
    label: text("name", 100),
    // Required, with the kind's own word for it, below.
    clientId: z.string().trim().max(200).default(""),
    secret: text("secret", 2000),
    // Required where the kind takes one (Microsoft's developer token), below; ignored elsewhere.
    developerToken: z
      .string()
      .trim()
      .max(200, "Keep the developer token to 200 characters.")
      .default(""),
  })
  .superRefine((v, ctx) => {
    if (!v.clientId) {
      ctx.addIssue({
        code: "custom",
        path: ["clientId"],
        message: `Enter the ${APP_KINDS[v.kind].clientIdLabel}.`,
      });
    }
    const token = APP_KINDS[v.kind].token;
    if (token && !v.developerToken) {
      ctx.addIssue({
        code: "custom",
        path: ["developerToken"],
        message: `Enter the ${token.label.toLowerCase()}.`,
      });
    }
  });

/** The secret an app is sealed with: for Microsoft, its client secret and developer token together. */
export function sealedSecret(app: {
  kind: PlatformAppKind;
  secret: string;
  developerToken: string;
}): string {
  return APP_KINDS[app.kind].token
    ? microsoftAppSecret({ clientSecret: app.secret, developerToken: app.developerToken })
    : app.secret;
}

/** A new name, and a new secret only when one is typed: left blank, the stored one stays. */
export const EditAppForm = z.object({
  slug: z.string().min(1).max(200),
  appId: z.uuid(),
  label: text("name", 100),
  secret: z
    .string()
    .trim()
    .max(2000, "Keep the secret to 2000 characters.")
    .optional()
    .transform((v) => (v ? v : undefined)),
  /** Microsoft's: replaced together with the client secret, since both are sealed as one. */
  developerToken: z
    .string()
    .trim()
    .max(200, "Keep the developer token to 200 characters.")
    .optional()
    .transform((v) => (v ? v : undefined)),
});

export const RemoveAppForm = z.object({
  slug: z.string().min(1).max(200),
  appId: z.uuid(),
});

export type AppField = "label" | "clientId" | "secret" | "developerToken";

/** Shows or hides one connector on the workspace's "Add a connection" screens. */
export const ConnectorVisibilityForm = z.object({
  slug: z.string().min(1).max(200),
  provider: z.string().refine((p) => APP_MODELS.some((c) => c.provider === p)),
  shown: z.enum(["on", "off"]),
});
