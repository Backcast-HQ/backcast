// The API keys settings page: making, revoking and listing keys. Everything here runs inside
// inWorkspace (withMember), so RLS keeps it to the workspace; the role is checked again on every
// call. A new key's token is returned once, to the action that made it, and is never logged or
// stored.
import {
  createApiKey,
  getBrand,
  listApiKeys,
  listBrands,
  revokeApiKey,
  type ApiKeySummary,
  type BrandSummary,
  type MembershipRole,
  type ScopedTx,
} from "@backcast/db";
import { ALL_BRANDS, canManageApiKeys, type KeyField, type NewKeyInput } from "./api-key-forms.ts";

export type MakeKeyResult =
  | { ok: true; name: string; keyId: string; token: string }
  | { ok: false; field?: KeyField; error: string };

export interface ApiKeyRow {
  keyId: string;
  name: string;
  /** "All brands", the brand's name, or "An archived brand". */
  scope: string;
  /** Whether its queries also return internal targets. */
  internal: boolean;
  /** Scoped to a brand that's been archived: the key no longer works, though not revoked. */
  stopped: boolean;
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
}

/**
 * The keys as the page shows them. A key scoped to an archived brand has stopped working, and the
 * brand isn't in the list any more, so it says so instead of naming it.
 */
export function describeKeys(keys: ApiKeySummary[], brands: BrandSummary[]): ApiKeyRow[] {
  const names = new Map(brands.map((c) => [c.id, c.name]));
  return keys.map((k) => ({
    keyId: k.keyId,
    name: k.name,
    scope: k.brandId === null ? "All brands" : (names.get(k.brandId) ?? "An archived brand"),
    internal: k.targetVisibility === "internal",
    stopped: k.brandId !== null && !names.has(k.brandId),
    createdAt: k.createdAt,
    lastUsedAt: k.lastUsedAt,
    revokedAt: k.revokedAt,
  }));
}

/** What the settings page reads: the keys, and the brands a new key can be scoped to. */
export async function loadApiKeys(
  tx: ScopedTx,
  workspaceId: string,
): Promise<{ keys: ApiKeyRow[]; brands: BrandSummary[] }> {
  const brands = await listBrands(tx);
  return { keys: describeKeys(await listApiKeys(tx, workspaceId), brands), brands };
}

/**
 * Makes a key for an owner or admin. A key for one brand only ever sees targets shared with the
 * brand (ADR 0011), so asking for internal targets on one is refused, not quietly narrowed.
 */
export async function makeApiKey(
  tx: ScopedTx,
  who: { workspaceId: string; userId: string; role: MembershipRole },
  input: NewKeyInput,
): Promise<MakeKeyResult> {
  if (!canManageApiKeys(who.role)) {
    return { ok: false, error: "Only owners and admins can make API keys." };
  }
  let brandId: string | null = null;
  if (input.scope !== ALL_BRANDS) {
    if (input.visibility === "internal") {
      return {
        ok: false,
        field: "visibility",
        error: "A key for one brand only sees shared targets.",
      };
    }
    // RLS hides other workspaces' brands, and archived ones can't be queried.
    const brand = await getBrand(tx, input.scope);
    if (!brand) return { ok: false, field: "scope", error: "That brand isn't in this workspace." };
    brandId = brand.id;
  }
  const { keyId, token } = await createApiKey(tx, who.workspaceId, {
    name: input.name,
    brandId,
    createdBy: who.userId,
    targetVisibility: input.visibility,
  });
  return { ok: true, name: input.name, keyId, token };
}

/** Revokes a key for an owner or admin. "missing" when it isn't a live key of this workspace. */
export async function revokeKey(
  tx: ScopedTx,
  who: { workspaceId: string; role: MembershipRole },
  keyId: string,
): Promise<"revoked" | "forbidden" | "missing"> {
  if (!canManageApiKeys(who.role)) return "forbidden";
  return (await revokeApiKey(tx, who.workspaceId, keyId)) ? "revoked" : "missing";
}

/** An instant as a date and time in UTC, such as "Dec 7, 2026, 5:00 PM". */
export function formatKeyTime(at: Date, locale?: string): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone: "UTC",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(at);
}
