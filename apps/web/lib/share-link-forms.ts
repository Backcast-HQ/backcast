// The share link forms' rules (ADR 0020): who may make and revoke links, and what the forms
// accept. No database here, so the browser's form can share the constants.
import type { MembershipRole } from "@backcast/db";
import { z } from "zod";

/**
 * Who sees and copies which links (ADR 0020): owners and admins every link in the workspace, a
 * member only the ones they made.
 */
export function canManageAllShareLinks(role: MembershipRole): boolean {
  return role === "owner" || role === "admin";
}

/**
 * Who makes and revokes links (ADR 0020, "Amended at build: roles"): owners and admins. A link
 * opens a report to anyone without signing in, so members don't make them.
 */
export function canShareReports(role: MembershipRole): boolean {
  return role === "owner" || role === "admin";
}

/** The longest label, as the table allows (migration 0036). */
export const SHARE_LABEL_MAX = 80;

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

/**
 * A new link: only to a saved report (ADR 0020). Brand links (the monthly report and the Overview)
 * made before keep working until revoked, but no new ones are made.
 */
export const NewShareLinkForm = z.object({
  ...common,
  kind: z.literal("saved_report"),
  reportId: z.uuid(),
});
/** The form without its slug. */
export type NewShareLinkInput = Omit<z.infer<typeof NewShareLinkForm>, "slug">;
export type ShareLinkField = "label" | "through";

export const ShareLinkRef = z.object({
  slug: z.string().min(1).max(200),
  brandId: z.uuid(),
  linkId: z.string().regex(/^[a-z0-9]{16}$/),
});
