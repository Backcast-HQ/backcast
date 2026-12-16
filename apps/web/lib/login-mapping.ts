// Mapping a workspace login's accounts to brands, from Integrations (ADR 0010, "Adding a login";
// asked for by EJ on 2026-12-16). Each account the login reaches can go to one brand at a time:
// as a new connection, or as another way in to the brand's existing connection to that account.
// Nothing is made until the person submits. Pure, so it's tested without a database.
import { MAX_ACCOUNTS } from "./connect.ts";

export interface MappingBrand {
  id: string;
  name: string;
}

/** A connection of the login's provider, as `providerConnections` lists it. */
export interface MappedConnection {
  brandId: string;
  brandName: string;
  externalAccountId: string;
  servedByLogin: boolean;
}

export interface BrandChoice {
  brandId: string;
  label: string;
  /** What mapping the account to this brand would do. `served`: nothing, so it can't be chosen. */
  does: "add" | "link" | "served";
}

/**
 * The brands an account can be mapped to, by name: each says whether it would add a connection,
 * link this login to the brand's existing one, or change nothing because the login serves it.
 */
export function brandChoices(
  accountId: string,
  brands: readonly MappingBrand[],
  connections: readonly MappedConnection[],
): BrandChoice[] {
  return brands.map((b) => {
    const found = connections.find((c) => c.brandId === b.id && c.externalAccountId === accountId);
    if (!found) return { brandId: b.id, label: b.name, does: "add" };
    if (found.servedByLogin) {
      return { brandId: b.id, label: `${b.name} (connected with this login)`, does: "served" };
    }
    return { brandId: b.id, label: `${b.name} (connected: adds this login)`, does: "link" };
  });
}

/** Where an account is connected already, in words: "Acme, Bravo", or null when nowhere. */
export function connectedIn(
  accountId: string,
  connections: readonly MappedConnection[],
): string | null {
  const names = connections
    .filter((c) => c.externalAccountId === accountId)
    .map((c) => (c.servedByLogin ? c.brandName : `${c.brandName} (another login)`));
  return names.length > 0 ? names.join(", ") : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The form field an account's brand is chosen in. */
export const mapField = (accountId: string) => `brand:${accountId}`;

export type ParsedMapping =
  { ok: true; byBrand: Map<string, string[]>; count: number } | { ok: false; error: string };

/**
 * The accounts a submitted form maps, grouped by brand. An account left on "Don't map" is skipped;
 * a brand that isn't an id is refused, as is more than `MAX_ACCOUNTS` at once.
 */
export function parseMapping(form: FormData): ParsedMapping {
  const byBrand = new Map<string, string[]>();
  let count = 0;
  for (const [key, value] of form.entries()) {
    if (!key.startsWith("brand:") || typeof value !== "string" || value === "") continue;
    const accountId = key.slice("brand:".length);
    if (!accountId) continue;
    if (!UUID.test(value)) return { ok: false, error: "That brand can't be chosen." };
    const ids = byBrand.get(value) ?? [];
    if (!ids.includes(accountId)) {
      ids.push(accountId);
      count += 1;
    }
    byBrand.set(value, ids);
  }
  if (count === 0) return { ok: false, error: "Choose a brand for at least one account." };
  if (count > MAX_ACCOUNTS) {
    return { ok: false, error: `Map at most ${MAX_ACCOUNTS} accounts at a time.` };
  }
  return { ok: true, byBrand, count };
}
