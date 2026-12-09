// The Apps settings forms' rules and words: who may use them, what they accept, and what each kind
// of app is called. No database here, so the browser's form can share them.
import type { MembershipRole, PlatformAppKind } from "@backcast/db";
import { z } from "zod";

/** Owners and admins add and remove apps; members see the list. Checked again on the server. */
export function canManageApps(role: MembershipRole): boolean {
  return role === "owner" || role === "admin";
}

export interface AppKindCopy {
  /** The section heading and the thing added. */
  title: string;
  noun: string;
  /** The public id's label; absent for a developer token, which has none. */
  clientIdLabel?: string;
  secretLabel: string;
  help: string;
}

export const APP_KINDS: Readonly<Record<PlatformAppKind, AppKindCopy>> = {
  shopify: {
    title: "Shopify apps",
    noun: "Shopify app",
    clientIdLabel: "Client ID",
    secretLabel: "Client secret",
    help: "From the app's settings in the Shopify Partner Dashboard or Dev Dashboard. A public app can serve every brand; a custom app serves the one store it was made for.",
  },
  meta: {
    title: "Meta apps",
    noun: "Meta app",
    clientIdLabel: "App ID",
    secretLabel: "App secret",
    help: "From the app's Settings → Basic in Meta for Developers, with Facebook Login for Business and the Marketing API added.",
  },
  "google-ads": {
    title: "Google Ads developer tokens",
    noun: "developer token",
    secretLabel: "Developer token",
    help: "From API Center in the Google Ads manager account. Add one for each manager account your logins reach brands through.",
  },
};

export const KIND_ORDER: readonly PlatformAppKind[] = ["shopify", "meta", "google-ads"];

const text = (label: string, max: number) =>
  z
    .string(`Enter the ${label}.`)
    .trim()
    .min(1, `Enter the ${label}.`)
    .max(max, `Keep the ${label} to ${max} characters.`);

export const NewAppForm = z
  .object({
    slug: z.string().min(1).max(200),
    kind: z.enum(["shopify", "meta", "google-ads"]),
    label: text("name", 100),
    clientId: z.string().trim().max(200).optional(),
    secret: text("secret", 2000),
  })
  .superRefine((v, ctx) => {
    if (v.kind !== "google-ads" && !v.clientId) {
      ctx.addIssue({
        code: "custom",
        path: ["clientId"],
        message: `Enter the ${APP_KINDS[v.kind].clientIdLabel ?? "ID"}.`,
      });
    }
  });

export const RemoveAppForm = z.object({
  slug: z.string().min(1).max(200),
  appId: z.uuid(),
});

export type AppField = "label" | "clientId" | "secret";
