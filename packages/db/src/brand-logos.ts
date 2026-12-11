// A brand's logo (ADR 0029, migration 0057): one row per brand in `brand_logos`, under RLS, deleted
// with its brand. The app checks the file (type by its bytes, size, sides) before it gets here, and
// reads the brand through `getBrand` first, so an archived brand's logo is never served or set.
import { eq } from "drizzle-orm";
import { brandLogos, type LogoType } from "./schema/tenancy.ts";
import type { ScopedTx } from "./tenant.ts";

export interface BrandLogo {
  contentType: LogoType;
  bytes: Buffer;
  /** Lowercase hex SHA-256 of the bytes: the logo's URL carries it. */
  sha256: string;
  width: number;
  height: number;
}

/**
 * Sets a brand's logo, replacing any it had. Run inside withMember; the caller decides which roles
 * may and checks the brand is there and not archived. RLS refuses a workspaceId other than the
 * transaction's own.
 */
export async function setBrandLogo(
  tx: ScopedTx,
  workspaceId: string,
  brandId: string,
  logo: BrandLogo,
): Promise<void> {
  const row = { ...logo, createdAt: new Date() };
  await tx
    .insert(brandLogos)
    .values({ workspaceId, brandId, ...row })
    .onConflictDoUpdate({ target: [brandLogos.workspaceId, brandLogos.brandId], set: row });
}

/** A brand's logo, bytes included, or null when it has none. */
export async function getBrandLogo(tx: ScopedTx, brandId: string): Promise<BrandLogo | null> {
  const [row] = await tx
    .select({
      contentType: brandLogos.contentType,
      bytes: brandLogos.bytes,
      sha256: brandLogos.sha256,
      width: brandLogos.width,
      height: brandLogos.height,
    })
    .from(brandLogos)
    .where(eq(brandLogos.brandId, brandId));
  return row ?? null;
}

/** Removes a brand's logo. False when it had none. */
export async function removeBrandLogo(tx: ScopedTx, brandId: string): Promise<boolean> {
  const rows = await tx
    .delete(brandLogos)
    .where(eq(brandLogos.brandId, brandId))
    .returning({ brandId: brandLogos.brandId });
  return rows.length > 0;
}
