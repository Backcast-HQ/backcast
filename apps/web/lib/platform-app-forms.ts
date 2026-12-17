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
      "Developer apps people sign in to TikTok for Business through to connect advertisers.",
    noun: "TikTok app",
    clientIdLabel: "App ID",
    secretLabel: "Secret",
    help: "From the app's page under My Apps in TikTok API for Business. Give the app the Ad Account Management and Reporting permissions, read only.",
  },
  linkedin: {
    title: "LinkedIn",
    description: "Developer apps people sign in to LinkedIn through to connect ad accounts.",
    noun: "LinkedIn app",
    clientIdLabel: "Client ID",
    secretLabel: "Client secret",
    help: "From the app's Auth tab in the LinkedIn Developer Portal. The app needs the Advertising API product.",
  },
  pinterest: {
    title: "Pinterest",
    description: "Developer apps people sign in to Pinterest through to connect ad accounts.",
    noun: "Pinterest app",
    clientIdLabel: "App ID",
    secretLabel: "App secret key",
    help: "From the app's page under My apps at developers.pinterest.com. The app needs Standard access, which the ads:read scope asks for, and this server's callback URL among its redirect URIs.",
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
};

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
  "klaviyo",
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
    kind: z.enum(["google", "shopify", "meta", "tiktok", "linkedin", "pinterest", "klaviyo"]),
    label: text("name", 100),
    // Required, with the kind's own word for it, below.
    clientId: z.string().trim().max(200).default(""),
    secret: text("secret", 2000),
  })
  .superRefine((v, ctx) => {
    if (!v.clientId) {
      ctx.addIssue({
        code: "custom",
        path: ["clientId"],
        message: `Enter the ${APP_KINDS[v.kind].clientIdLabel}.`,
      });
    }
  });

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
});

export const RemoveAppForm = z.object({
  slug: z.string().min(1).max(200),
  appId: z.uuid(),
});

export type AppField = "label" | "clientId" | "secret";

/** Shows or hides one connector on the workspace's "Add a connection" screens. */
export const ConnectorVisibilityForm = z.object({
  slug: z.string().min(1).max(200),
  provider: z.string().refine((p) => APP_MODELS.some((c) => c.provider === p)),
  shown: z.enum(["on", "off"]),
});
