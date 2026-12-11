// The team's side of share links (ADR 0020): making, copying, revoking and listing a brand's
// links. Runs inside inWorkspace (withMember), so RLS keeps it to the workspace; who may handle
// which link is checked again on every call. A token goes back only to the action that made or
// copied it, and is never logged.
import {
  createShareLink,
  getBrand,
  getPublishedReport,
  listMembers,
  listShareLinks,
  revokeShareLink,
  shareLinkToken,
  type MembershipRole,
  type ScopedTx,
  type ShareLinkSummary,
  type Vault,
} from "@backcast/db";
import { COMPARES, RANGES, todayIn } from "./overview.ts";
import { lastCompleteMonth, monthLabel } from "./report.ts";
import {
  canManageAllShareLinks,
  type NewShareLinkInput,
  type ShareLinkField,
} from "./share-link-forms.ts";
import { expiryFor, readShareView, shareViewFor, type SharedView } from "./share-views.ts";

export type MakeShareLinkResult =
  | { ok: true; linkId: string; token: string }
  | { ok: false; field?: ShareLinkField; error: string };

export type ShareLinkState = "live" | "expired" | "revoked";

export interface ShareLinkRow {
  linkId: string;
  label: string | null;
  view: SharedView | null;
  state: ShareLinkState;
  /** The member who made it, by name or email; null once they've left. */
  madeBy: string | null;
  /** Whether the reader of this list may copy and revoke it: theirs, or they're an owner or admin. */
  mine: boolean;
  createdAt: Date;
  expiresAt: Date | null;
  revokedAt: Date | null;
  viewCount: number;
  lastViewedAt: Date | null;
}

interface Who {
  workspaceId: string;
  userId: string;
  role: MembershipRole;
}

/** The view a form asks for. */
function viewFrom(input: NewShareLinkInput): SharedView {
  if (input.kind === "saved_report") {
    return { kind: input.kind, brandId: input.brandId, reportId: input.reportId, controls: {} };
  }
  return input.kind === "brand_report"
    ? { kind: input.kind, brandId: input.brandId, controls: { month: input.month } }
    : {
        kind: input.kind,
        brandId: input.brandId,
        controls: {
          range: input.range,
          compare: input.compare,
          metric: input.metric || null,
        },
      };
}

type TokenVault = Pick<Vault, "encrypt" | "decrypt">;

/** Holds a member to their own links; owners and admins to none. */
const ownOnly = (who: Pick<Who, "userId" | "role">) =>
  canManageAllShareLinks(who.role) ? {} : { createdBy: who.userId };

/**
 * Makes a link for any member. A link chosen to run through a day stops at the end of that day in
 * the brand's time zone; a fixed month must be one that's finished; a saved report must be this
 * brand's and published, since a link shows its latest published version.
 */
export async function makeShareLink(
  tx: ScopedTx,
  vault: TokenVault,
  who: Who,
  input: NewShareLinkInput,
  now: Date,
): Promise<MakeShareLinkResult> {
  const brand = await getBrand(tx, input.brandId);
  if (!brand) return { ok: false, error: "This brand no longer exists." };
  const today = todayIn(brand.reportingTimeZone, now);
  let expiresAt: Date | null = null;
  if (input.through) {
    expiresAt = expiryFor(input.through, brand.reportingTimeZone);
    if (!expiresAt) return { ok: false, field: "through", error: "Pick a day." };
    if (input.through < today) {
      return { ok: false, field: "through", error: "That day has already passed." };
    }
  }
  if (input.kind === "saved_report") {
    const report = await getPublishedReport(tx, brand.id, input.reportId);
    if (!report) {
      return { ok: false, error: "Publish this report first: a link shows what's published." };
    }
  }
  if (input.kind === "brand_report" && input.month !== "latest") {
    if (input.month > lastCompleteMonth(today)) {
      return { ok: false, field: "month", error: "That month hasn't finished yet." };
    }
  }
  const made = await createShareLink(
    tx,
    vault,
    who.workspaceId,
    {
      brandId: brand.id,
      view: shareViewFor(viewFrom(input)),
      label: input.label || null,
      expiresAt,
      createdBy: who.userId,
    },
    now,
  );
  return { ok: true, ...made };
}

/**
 * Revokes a link: any link for an owner or admin, a member's own for a member. Already revoked,
 * someone else's, or not this workspace's: nothing changes.
 */
export async function revokeLink(
  tx: ScopedTx,
  who: Who,
  linkId: string,
  now: Date,
): Promise<boolean> {
  return revokeShareLink(tx, who.workspaceId, linkId, { now, ...ownOnly(who) });
}

/** A live link's token, to copy again, for whoever may see it; null otherwise. Never log it. */
export async function copyLink(
  tx: ScopedTx,
  vault: TokenVault,
  who: Who,
  linkId: string,
  now: Date,
): Promise<string | null> {
  return shareLinkToken(tx, vault, who.workspaceId, linkId, { now, ...ownOnly(who) });
}

/** The links as the page shows them: whether each still works, and who made it. */
export function describeLinks(
  links: readonly ShareLinkSummary[],
  names: ReadonlyMap<string, string>,
  who: Pick<Who, "userId" | "role">,
  now: Date,
): ShareLinkRow[] {
  const all = canManageAllShareLinks(who.role);
  return links.map((l) => ({
    linkId: l.linkId,
    label: l.label,
    view: readShareView(l.view, l.brandId),
    state: l.revokedAt ? "revoked" : l.expiresAt && l.expiresAt <= now ? "expired" : "live",
    madeBy: l.createdBy ? (names.get(l.createdBy) ?? null) : null,
    mine: all || l.createdBy === who.userId,
    createdAt: l.createdAt,
    expiresAt: l.expiresAt,
    revokedAt: l.revokedAt,
    viewCount: l.viewCount,
    lastViewedAt: l.lastViewedAt,
  }));
}

/**
 * A brand's links as one reader sees them, live ones first, then newest first: every link for an
 * owner or admin, a member's own for a member. With `reportId`, only that saved report's links.
 */
export async function loadShareLinks(
  tx: ScopedTx,
  who: Who,
  brandId: string,
  now: Date,
  reportId?: string,
): Promise<ShareLinkRow[]> {
  const members = await listMembers(tx);
  const names = new Map(members.map((m) => [m.userId, m.name ?? m.email]));
  const links = reportId
    ? await listShareLinks(tx, who.workspaceId, brandId, "saved_report", reportId)
    : await listShareLinks(tx, who.workspaceId, brandId);
  const rows = describeLinks(links, names, who, now).filter((r) => r.mine);
  const rank = (r: ShareLinkRow) => (r.state === "live" ? 0 : 1);
  return rows.sort((a, b) => rank(a) - rank(b));
}

/**
 * What a link shows, in words: "Report · latest complete month", "Overview · Last month", or for a
 * saved report its name when known.
 */
export function describeView(
  view: SharedView | null,
  locale?: string,
  reportName?: string,
): string {
  if (!view) return "A view this version can't open";
  if (view.kind === "saved_report") return reportName ?? "Saved report";
  if (view.kind === "brand_report") {
    const { month } = view.controls;
    return `Report · ${month === "latest" ? "latest complete month" : monthLabel(month, locale)}`;
  }
  const { range, compare } = view.controls;
  const against = compare === "none" ? "" : `, vs ${COMPARES[compare].toLowerCase()}`;
  return `Overview · ${RANGES[range]}${against}`;
}

/** The last day a link works, in the brand's zone: the day before it stops. */
export function lastDay(expiresAt: Date, timeZone: string): string {
  return todayIn(timeZone, new Date(expiresAt.getTime() - 1));
}
