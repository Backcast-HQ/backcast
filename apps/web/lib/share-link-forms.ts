// The share link forms' rules (ADR 0020): whether the feature is on, who may make and revoke links,
// and what the forms accept. No database here, so the browser's form can share the constants.
import type { MembershipRole } from "@backcast/db";
import { z } from "zod";
import { COMPARES, OVERVIEW_METRICS, RANGES, type OverviewMetric } from "./overview.ts";

/**
 * Share links are off until the public page ships: BACKCAST_SHARE_LINKS=on turns the team's
 * screens on. Off, no page shows them and their actions refuse.
 */
export function shareLinksEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.BACKCAST_SHARE_LINKS === "on";
}

/**
 * Who sees, copies and revokes which links (ADR 0020): any member makes links; owners and admins
 * handle every link in the workspace, a member only their own.
 */
export function canManageAllShareLinks(role: MembershipRole): boolean {
  return role === "owner" || role === "admin";
}

/** The longest label, as the table allows (migration 0036). */
export const SHARE_LABEL_MAX = 80;

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const common = {
  slug: z.string().min(1).max(200),
  brandId: z.uuid(),
  label: z
    .string()
    .trim()
    .max(SHARE_LABEL_MAX, `Keep the label to ${SHARE_LABEL_MAX} characters.`)
    .default(""),
  /** The last day the link works, in the brand's time zone. Blank: no end. */
  through: z.union([z.literal(""), z.string().regex(DAY, "Pick a day.")]).default(""),
};

const keys = <T extends object>(o: T) => Object.keys(o) as [Extract<keyof T, string>];

export const NewShareLinkForm = z.discriminatedUnion("kind", [
  z.object({
    ...common,
    kind: z.literal("brand_report"),
    month: z.union([z.literal("latest"), z.string().regex(MONTH)], "Pick which month it shows."),
  }),
  z.object({
    ...common,
    kind: z.literal("brand_overview"),
    range: z.enum(keys(RANGES)),
    compare: z.enum(keys(COMPARES)),
    metric: z
      .union([z.literal(""), z.enum(OVERVIEW_METRICS as [OverviewMetric, ...OverviewMetric[]])])
      .default(""),
  }),
]);
type NewShareLinkFields = z.infer<typeof NewShareLinkForm>;
/** The form without its slug, each kind kept apart. */
export type NewShareLinkInput = NewShareLinkFields extends infer T
  ? T extends unknown
    ? Omit<T, "slug">
    : never
  : never;
export type ShareLinkField = "label" | "through" | "month";

export const ShareLinkRef = z.object({
  slug: z.string().min(1).max(200),
  brandId: z.uuid(),
  linkId: z.string().regex(/^[a-z0-9]{16}$/),
});
