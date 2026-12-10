// Read-only share links (ADR 0020). A link reads `<link id>_<secret>`. The link id is public and
// finds the row; only a SHA-256 of the secret is stored and it's compared in constant time, as with
// API keys, so a leaked table holds no working link. Making, listing, revoking and counting views
// run inside withWorkspace; opening a presented link runs as backcast_system (system.ts), since the
// workspace isn't known until the link is found.
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { hashSecret } from "./api-keys.ts";
import { shareLinks, type ShareViewKind } from "./schema/share-links.ts";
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
}

export interface ShareLinkSummary {
  linkId: string;
  brandId: string;
  view: ShareView;
  label: string | null;
  createdBy: string | null;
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

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Makes a link. Returns its token, which goes to the person once and is never stored or logged;
 * only the secret's hash is kept. The caller checks the role and the view's controls.
 */
export async function createShareLink(
  tx: ScopedTx,
  workspaceId: string,
  link: NewShareLink,
  now = new Date(),
): Promise<{ linkId: string; token: string }> {
  const label = link.label?.trim().replace(/\s+/g, " ") || null;
  if (label !== null && label.length > SHARE_LABEL_MAX) {
    throw new RangeError(`a share link's label is at most ${SHARE_LABEL_MAX} characters`);
  }
  if (link.view.id !== link.brandId) {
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
    createdBy: link.createdBy ?? null,
    createdAt: now,
    expiresAt: link.expiresAt ?? null,
  });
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
  createdAt: shareLinks.createdAt,
  expiresAt: shareLinks.expiresAt,
  revokedAt: shareLinks.revokedAt,
  viewCount: shareLinks.viewCount,
  lastViewedAt: shareLinks.lastViewedAt,
};

/** A brand's links, newest first, revoked and expired ones too, without their hashes. */
export async function listShareLinks(
  tx: ScopedTx,
  workspaceId: string,
  brandId: string,
  kind?: ShareViewKind,
): Promise<ShareLinkSummary[]> {
  const rows = await tx
    .select(summary)
    .from(shareLinks)
    .where(
      and(
        eq(shareLinks.workspaceId, workspaceId),
        eq(shareLinks.brandId, brandId),
        kind ? eq(shareLinks.viewKind, kind) : undefined,
      ),
    )
    .orderBy(desc(shareLinks.createdAt), shareLinks.linkId);
  return rows.map(({ viewKind, viewId, controls, ...rest }) => ({
    ...rest,
    view: { kind: viewKind, id: viewId, controls },
  }));
}

/** Revokes a link at once. Returns whether a live link was revoked. */
export async function revokeShareLink(
  tx: ScopedTx,
  workspaceId: string,
  id: string,
  now = new Date(),
): Promise<boolean> {
  const rows = await tx
    .update(shareLinks)
    .set({ revokedAt: now })
    .where(
      and(
        eq(shareLinks.workspaceId, workspaceId),
        eq(shareLinks.linkId, id),
        isNull(shareLinks.revokedAt),
      ),
    )
    .returning({ linkId: shareLinks.linkId });
  return rows.length > 0;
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
