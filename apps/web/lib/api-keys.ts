// The API keys settings page: making, revoking and listing keys. Everything here runs inside
// inWorkspace (withMember), so RLS keeps it to the workspace; the role is checked again on every
// call. A new key's token is returned once, to the action that made it, and is never logged or
// stored.
import {
  createApiKey,
  getClient,
  listApiKeys,
  listClients,
  revokeApiKey,
  type ApiKeySummary,
  type ClientSummary,
  type MembershipRole,
  type ScopedTx,
} from "@backcast/db";
import { ALL_CLIENTS, canManageApiKeys, type KeyField, type NewKeyInput } from "./api-key-forms.ts";

export type MakeKeyResult =
  { ok: true; name: string; token: string } | { ok: false; field?: KeyField; error: string };

export interface ApiKeyRow {
  keyId: string;
  name: string;
  /** "All clients", the client's name, or "An archived client". */
  scope: string;
  /** Whether its queries also return internal targets. */
  internal: boolean;
  /** Scoped to a client that's been archived: the key no longer works, though not revoked. */
  stopped: boolean;
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
}

/**
 * The keys as the page shows them. A key scoped to an archived client has stopped working, and the
 * client isn't in the list any more, so it says so instead of naming it.
 */
export function describeKeys(keys: ApiKeySummary[], clients: ClientSummary[]): ApiKeyRow[] {
  const names = new Map(clients.map((c) => [c.id, c.name]));
  return keys.map((k) => ({
    keyId: k.keyId,
    name: k.name,
    scope: k.clientId === null ? "All clients" : (names.get(k.clientId) ?? "An archived client"),
    internal: k.targetVisibility === "internal",
    stopped: k.clientId !== null && !names.has(k.clientId),
    createdAt: k.createdAt,
    lastUsedAt: k.lastUsedAt,
    revokedAt: k.revokedAt,
  }));
}

/** What the settings page reads: the keys, and the clients a new key can be scoped to. */
export async function loadApiKeys(
  tx: ScopedTx,
  workspaceId: string,
): Promise<{ keys: ApiKeyRow[]; clients: ClientSummary[] }> {
  const clients = await listClients(tx);
  return { keys: describeKeys(await listApiKeys(tx, workspaceId), clients), clients };
}

/**
 * Makes a key for an owner or admin. A key for one client only ever sees targets shared with the
 * client (ADR 0011), so asking for internal targets on one is refused, not quietly narrowed.
 */
export async function makeApiKey(
  tx: ScopedTx,
  who: { workspaceId: string; userId: string; role: MembershipRole },
  input: NewKeyInput,
): Promise<MakeKeyResult> {
  if (!canManageApiKeys(who.role)) {
    return { ok: false, error: "Only owners and admins can make API keys." };
  }
  let clientId: string | null = null;
  if (input.scope !== ALL_CLIENTS) {
    if (input.visibility === "internal") {
      return {
        ok: false,
        field: "visibility",
        error: "A key for one client only sees targets shared with the client.",
      };
    }
    // RLS hides other workspaces' clients, and archived ones can't be queried.
    const client = await getClient(tx, input.scope);
    if (!client)
      return { ok: false, field: "scope", error: "That client isn't in this workspace." };
    clientId = client.id;
  }
  const { token } = await createApiKey(tx, who.workspaceId, {
    name: input.name,
    clientId,
    createdBy: who.userId,
    targetVisibility: input.visibility,
  });
  return { ok: true, name: input.name, token };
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
