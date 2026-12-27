// The competitor domains saved on a brand (ADR 0022, settled answer 6): its SEO connections read
// them beside the brand's own domain. The brand holds the list; each SEO connection's config holds
// a copy (`competitors`), changed in the same transaction, so a change reads their history again.
// Run inside withMember (or withWorkspace); the caller decides which roles may change it.
import { and, count, countDistinct, eq, inArray, isNull } from "drizzle-orm";
import { setConnectionConfig, type ResetStreams } from "./brand-connections.ts";
import { connections } from "./schema/connections.ts";
import { brands } from "./schema/tenancy.ts";
import { rankKeywords } from "./schema/wh.ts";
import { recordAudit } from "./audit.ts";
import type { ScopedTx } from "./tenant.ts";

/** The most competitors a brand keeps (the column's own check). */
export const MAX_SEO_COMPETITORS = 10;

/** The providers whose connections read a brand's competitors. */
export const SEO_COMPETITOR_PROVIDERS: readonly string[] = ["semrush"];

/** A brand's saved competitor domains, in the order saved; empty when it's gone or archived. */
export async function getSeoCompetitors(tx: ScopedTx, brandId: string): Promise<string[]> {
  const [row] = await tx
    .select({ competitors: brands.seoCompetitors })
    .from(brands)
    .where(and(eq(brands.id, brandId), isNull(brands.archivedAt)));
  return row?.competitors ?? [];
}

/**
 * Saves a brand's competitor domains (already lowercase hosts, at most MAX_SEO_COMPETITORS,
 * without repeats) and copies them into each of its SEO connections' config, leaving out the
 * connection's own domain. `resetStreams` says which of a connection's streams a change resets.
 * False when the brand is gone or archived.
 */
export async function setSeoCompetitors(
  tx: ScopedTx,
  brandId: string,
  domains: readonly string[],
  opts: { resetStreams?: (provider: string) => ResetStreams | undefined } = {},
): Promise<boolean> {
  const list = [...new Set(domains)];
  if (list.length > MAX_SEO_COMPETITORS) {
    throw new RangeError(`a brand keeps at most ${MAX_SEO_COMPETITORS} competitors`);
  }
  const updated = await tx
    .update(brands)
    .set({ seoCompetitors: list })
    .where(and(eq(brands.id, brandId), isNull(brands.archivedAt)))
    .returning({ id: brands.id, label: brands.name });
  if (updated.length === 0) return false;
  const targets = updated.map((b) => ({ type: "brand", ...b }));
  await recordAudit(tx, "brand.changed", targets, "competitors");
  const seo = await tx
    .select({ id: connections.id, provider: connections.provider, config: connections.config })
    .from(connections)
    .where(
      and(
        eq(connections.brandId, brandId),
        inArray(connections.provider, [...SEO_COMPETITOR_PROVIDERS]),
        isNull(connections.removedAt),
      ),
    );
  for (const c of seo) {
    const own = typeof c.config.domain === "string" ? c.config.domain : null;
    const reset = opts.resetStreams?.(c.provider);
    await setConnectionConfig(
      tx,
      brandId,
      c.id,
      { competitors: list.filter((d) => d !== own) },
      reset ? { resetStreams: reset } : {},
    );
  }
  return true;
}

/**
 * How many keywords a rank-tracking connection follows, across its tracking campaigns, and in how
 * many campaigns, as its last sync listed them: what each weekly read is billed for.
 */
export async function trackedKeywords(
  tx: ScopedTx,
  connectionId: string,
): Promise<{ keywords: number; campaigns: number }> {
  const [row] = await tx
    .select({ keywords: count(), campaigns: countDistinct(rankKeywords.trackingId) })
    .from(rankKeywords)
    .where(eq(rankKeywords.connectionId, connectionId));
  return { keywords: row?.keywords ?? 0, campaigns: row?.campaigns ?? 0 };
}
