// Read-only share links (ADR 0020). A link reads `<link id>_<secret>`. The link id is public and
// finds the row; a SHA-256 of the secret checks it, compared in constant time, as with API keys. So
// the team can copy a live link again, the token is also kept sealed with the workspace's data key
// (the vault): a leaked table alone holds no working link. Making, listing, copying, revoking and
// counting views run inside withWorkspace; opening a presented link runs as backcast_system
// (system.ts), since the workspace isn't known until the link is found.
import { and, desc, eq, gt, isNull, or, sql } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { hashSecret } from "./api-keys.ts";
import { reports } from "./schema/reports.ts";
import { shareLinks, type ShareViewKind } from "./schema/share-links.ts";
import type { Vault } from "./secrets/vault.ts";
import { recordAudit } from "./audit.ts";
import type { ScopedTx } from "./tenant.ts";

const LINK_ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
const TOKEN = /^([a-z0-9]{16})_([A-Za-z0-9_-]{43})$/;
export const SHARE_LABEL_MAX = 80;

/** A shareable view: what a link opens. Every view belongs to one brand. */
export interface ShareView {
  kind: ShareViewKind;
  id: string;
  /** The controls saved with it, checked by the app for its kind. */
  controls: Record<string, unknown>;
}

export interface NewShareLink {
  brandId: string;
  view: ShareView;
  label?: string | null;
  expiresAt?: Date | null;
  createdBy?: string | null;
  /** The plugin making it (ADR 0059), by name. Never with `createdBy`. */
  plugin?: string | null;
}

export interface ShareLinkSummary {
  linkId: string;
  brandId: string;
  view: ShareView;
  label: string | null;
  createdBy: string | null;
  /** The plugin that made it, by name; null for a member's link. */
  plugin: string | null;
  createdAt: Date;
  expiresAt: Date | null;
  revokedAt: Date | null;
  viewCount: number;
  lastViewedAt: Date | null;
}

/** The parts of a presented link token, or null if it isn't one. Says nothing about validity. */
export function parseShareToken(token: string): { linkId: string; secret: string } | null {
  const match = TOKEN.exec(token);
  return match ? { linkId: match[1] as string, secret: match[2] as string } : null;
}

function linkId(): string {
  // 16 characters from 36, rejection-sampled so every character is uniform.
  let out = "";
  while (out.length < 16) {
    for (const byte of randomBytes(32)) {
      if (byte < 252 && out.length < 16) out += LINK_ID_ALPHABET[byte % 36];
    }
  }
  return out;
}

/** The vault binds each sealed token to its link, so a copy only opens for its own row. */
const sealContext = (id: string) => `share-link:${id}:token`;

type TokenVault = Pick<Vault, "encrypt" | "decrypt">;

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Makes a link. Returns its token, which is never logged; the row keeps the secret's hash and the
 * token sealed with the workspace's data key. The caller checks the role and the view's controls.
 */
export async function createShareLink(
  tx: ScopedTx,
  vault: TokenVault,
  workspaceId: string,
  link: NewShareLink,
  now = new Date(),
): Promise<{ linkId: string; token: string }> {
  const label = link.label?.trim().replace(/\s+/g, " ") || null;
  if (label !== null && label.length > SHARE_LABEL_MAX) {
    throw new RangeError(`a share link's label is at most ${SHARE_LABEL_MAX} characters`);
  }
  if (link.view.kind === "saved_report") {
    // A saved report of this brand, published: a link shows its latest published version.
    const [report] = await tx
      .select({ published: reports.publishedVersion })
      .from(reports)
      .where(
        and(
          eq(reports.workspaceId, workspaceId),
          eq(reports.brandId, link.brandId),
          eq(reports.id, link.view.id),
        ),
      );
    if (!report) throw new RangeError("a saved report's link must name a report of its brand");
    if (report.published === null) {
      throw new RangeError("a report must be published before it's shared");
    }
  } else if (link.view.id !== link.brandId) {
    throw new RangeError("a brand's view must name that brand");
  }
  if (!isPlainObject(link.view.controls)) throw new RangeError("controls must be an object");
  if (link.expiresAt && link.expiresAt <= now) {
    throw new RangeError("a share link can't expire before it's made");
  }
  const id = linkId();
  const secret = randomBytes(32).toString("base64url");
  await tx.insert(shareLinks).values({
    workspaceId,
    linkId: id,
    brandId: link.brandId,
    viewKind: link.view.kind,
    viewId: link.view.id,
    controls: link.view.controls,
    label,
    secretHash: hashSecret(secret),
    tokenSealed: await vault.encrypt(tx, `${id}_${secret}`, sealContext(id)),
    createdBy: link.createdBy ?? null,
    plugin: link.plugin ?? null,
    createdAt: now,
    expiresAt: link.expiresAt ?? null,
  });
  await recordAudit(tx, "share_link.created", { type: "share_link", id, label });
  return { linkId: id, token: `${id}_${secret}` };
}

const summary = {
  linkId: shareLinks.linkId,
  brandId: shareLinks.brandId,
  viewKind: shareLinks.viewKind,
  viewId: shareLinks.viewId,
  controls: shareLinks.controls,
  label: shareLinks.label,
  createdBy: shareLinks.createdBy,
  plugin: shareLinks.plugin,
  createdAt: shareLinks.createdAt,
  expiresAt: shareLinks.expiresAt,
  revokedAt: shareLinks.revokedAt,
  viewCount: shareLinks.viewCount,
  lastViewedAt: shareLinks.lastViewedAt,
};

/**
 * A brand's links, newest first, revoked and expired ones too, without their hashes: of one kind,
 * and of one view of it (a saved report's id) when asked.
 */
export async function listShareLinks(
  tx: ScopedTx,
  workspaceId: string,
  brandId: string,
  kind?: ShareViewKind,
  viewId?: string,
): Promise<ShareLinkSummary[]> {
  const rows = await tx
    .select(summary)
    .from(shareLinks)
    .where(
      and(
        eq(shareLinks.workspaceId, workspaceId),
        eq(shareLinks.brandId, brandId),
        kind ? eq(shareLinks.viewKind, kind) : undefined,
        viewId ? eq(shareLinks.viewId, viewId) : undefined,
      ),
    )
    .orderBy(desc(shareLinks.createdAt), shareLinks.linkId);
  return rows.map(({ viewKind, viewId, controls, ...rest }) => ({
    ...rest,
    view: { kind: viewKind, id: viewId, controls },
  }));
}

/**
 * A live link's token, opened from its sealed copy, for a member to copy again; null when it's
 * revoked, expired, someone else's (with `createdBy`), or not this workspace's. Never log it.
 */
export async function shareLinkToken(
  tx: ScopedTx,
  vault: TokenVault,
  workspaceId: string,
  id: string,
  opts: { now?: Date; createdBy?: string } = {},
): Promise<string | null> {
  const now = opts.now ?? new Date();
  const [row] = await tx
    .select({ sealed: shareLinks.tokenSealed })
    .from(shareLinks)
    .where(
      and(
        eq(shareLinks.workspaceId, workspaceId),
        eq(shareLinks.linkId, id),
        isNull(shareLinks.revokedAt),
        or(isNull(shareLinks.expiresAt), gt(shareLinks.expiresAt, now)),
        opts.createdBy === undefined ? undefined : eq(shareLinks.createdBy, opts.createdBy),
      ),
    );
  if (!row) return null;
  return (await vault.decrypt(tx, row.sealed, sealContext(id))).reveal();
}

/**
 * Revokes a link at once. With `createdBy`, only a link that member made; with `plugin`, only one
 * that plugin made. Returns whether a live link was revoked.
 */
export async function revokeShareLink(
  tx: ScopedTx,
  workspaceId: string,
  id: string,
  opts: { now?: Date; createdBy?: string; plugin?: string } = {},
): Promise<boolean> {
  const rows = await tx
    .update(shareLinks)
    .set({ revokedAt: opts.now ?? new Date() })
    .where(
      and(
        eq(shareLinks.workspaceId, workspaceId),
        eq(shareLinks.linkId, id),
        isNull(shareLinks.revokedAt),
        opts.createdBy === undefined ? undefined : eq(shareLinks.createdBy, opts.createdBy),
        opts.plugin === undefined ? undefined : eq(shareLinks.plugin, opts.plugin),
      ),
    )
    .returning({ id: shareLinks.linkId, label: shareLinks.label });
  const targets = rows.map((r) => ({ type: "share_link", ...r }));
  await recordAudit(tx, "share_link.revoked", targets, "revoked");
  return rows.length > 0;
}

/** Revokes every live link to one saved report, as it's deleted. Returns how many. */
export async function revokeReportLinks(
  tx: ScopedTx,
  workspaceId: string,
  reportId: string,
  now = new Date(),
): Promise<number> {
  const rows = await tx
    .update(shareLinks)
    .set({ revokedAt: now })
    .where(
      and(
        eq(shareLinks.workspaceId, workspaceId),
        eq(shareLinks.viewKind, "saved_report"),
        eq(shareLinks.viewId, reportId),
        isNull(shareLinks.revokedAt),
      ),
    )
    .returning({ id: shareLinks.linkId, label: shareLinks.label });
  const targets = rows.map((r) => ({ type: "share_link", ...r }));
  await recordAudit(tx, "share_link.revoked", targets, "report_deleted");
  return rows.length;
}

/** Counts one view of a link. */
export async function recordShareView(
  tx: ScopedTx,
  workspaceId: string,
  id: string,
  now = new Date(),
): Promise<void> {
  await tx
    .update(shareLinks)
    .set({ viewCount: sql`${shareLinks.viewCount} + 1`, lastViewedAt: now })
    .where(and(eq(shareLinks.workspaceId, workspaceId), eq(shareLinks.linkId, id)));
}
