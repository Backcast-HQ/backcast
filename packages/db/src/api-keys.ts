// Query API keys (ADR 0004, ADR 0009). A key reads `bck_<key id>_<secret>`. The key id is public
// and finds the row; only a SHA-256 of the secret is stored, so a leaked table holds no usable key.
// Making, listing and revoking run inside withWorkspace; checking a presented key runs as
// backcast_system (system.ts), since the workspace isn't known until the key is found.
import type { TargetVisibility } from "./schema/goals.ts";
import { and, desc, eq, isNull } from "drizzle-orm";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { apiKeys, type ApiKeyPurpose } from "./schema/api-keys.ts";
import { workspaces } from "./schema/tenancy.ts";
import { recordAudit } from "./audit.ts";
import type { ScopedTx } from "./tenant.ts";

const PREFIX = "bck";
const KEY_ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
const KEY = /^bck_([a-z0-9]{16})_([A-Za-z0-9_-]{43})$/;

export interface NewApiKey {
  name: string;
  /** Null: every brand in the workspace. */
  brandId: string | null;
  createdBy?: string;
  /** Which targets its queries may return. Default `shared`: only shared targets. */
  targetVisibility?: TargetVisibility;
  /** Default `api`. `mcp` is the workspace's MCP key: use turnOnMcp, which keeps it to one. */
  purpose?: ApiKeyPurpose;
  /** Its MCP client may draft for `createdBy` (ADR 0037). Default false. */
  canDraft?: boolean;
}

export interface ApiKeySummary {
  keyId: string;
  name: string;
  brandId: string | null;
  targetVisibility: TargetVisibility;
  purpose: ApiKeyPurpose;
  /** Its MCP client may make drafts for the member who made it (ADR 0037). */
  canDraft: boolean;
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
}

/** The parts of a presented key, or null if it isn't one. Says nothing about whether it's valid. */
export function parseApiKey(token: string): { keyId: string; secret: string } | null {
  const match = KEY.exec(token);
  return match ? { keyId: match[1] as string, secret: match[2] as string } : null;
}

export function hashSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

/** Whether `secret` hashes to `hash`, in constant time. */
export function secretMatches(secret: string, hash: string): boolean {
  const given = Buffer.from(hashSecret(secret), "hex");
  const stored = Buffer.from(hash, "hex");
  return given.length === stored.length && timingSafeEqual(given, stored);
}

function keyId(): string {
  // 16 characters from 36: about 82 bits, rejection-sampled so every character is uniform.
  let out = "";
  while (out.length < 16) {
    for (const byte of randomBytes(32)) {
      if (byte < 252 && out.length < 16) out += KEY_ID_ALPHABET[byte % 36];
    }
  }
  return out;
}

/**
 * Makes a key. Returns the whole key, which is shown to the person once and never stored or
 * logged; only its hash is kept.
 */
export async function createApiKey(
  tx: ScopedTx,
  workspaceId: string,
  key: NewApiKey,
): Promise<{ keyId: string; token: string }> {
  const name = key.name.trim();
  if (name.length < 1 || name.length > 200) {
    throw new RangeError("an API key's name is 1 to 200 characters");
  }
  // A key for one brand feeds something outside the team: it never gets internal targets.
  if (key.brandId !== null && key.targetVisibility === "internal") {
    throw new RangeError("a key scoped to one brand only sees shared targets");
  }
  const id = keyId();
  const secret = randomBytes(32).toString("base64url");
  await tx.insert(apiKeys).values({
    workspaceId,
    keyId: id,
    name,
    brandId: key.brandId,
    secretHash: hashSecret(secret),
    createdBy: key.createdBy ?? null,
    targetVisibility: key.targetVisibility ?? "shared",
    purpose: key.purpose ?? "api",
    canDraft: key.canDraft ?? false,
  });
  await recordAudit(tx, "api_key.created", { type: "api_key", id, label: name });
  return { keyId: id, token: `${PREFIX}_${id}_${secret}` };
}

/** The workspace's keys, newest first, without their hashes. */
export async function listApiKeys(tx: ScopedTx, workspaceId: string): Promise<ApiKeySummary[]> {
  return tx
    .select({
      targetVisibility: apiKeys.targetVisibility,
      keyId: apiKeys.keyId,
      name: apiKeys.name,
      brandId: apiKeys.brandId,
      purpose: apiKeys.purpose,
      canDraft: apiKeys.canDraft,
      createdAt: apiKeys.createdAt,
      lastUsedAt: apiKeys.lastUsedAt,
      revokedAt: apiKeys.revokedAt,
    })
    .from(apiKeys)
    .where(eq(apiKeys.workspaceId, workspaceId))
    .orderBy(desc(apiKeys.createdAt));
}

/** Revokes a key at once. Returns whether a live key was revoked. */
export async function revokeApiKey(
  tx: ScopedTx,
  workspaceId: string,
  id: string,
): Promise<boolean> {
  const rows = await tx
    .update(apiKeys)
    .set({ revokedAt: new Date() })
    .where(
      and(eq(apiKeys.workspaceId, workspaceId), eq(apiKeys.keyId, id), isNull(apiKeys.revokedAt)),
    )
    .returning({ id: apiKeys.keyId, label: apiKeys.name });
  await recordRevoked(tx, rows);
  return rows.length > 0;
}

/** The MCP key's name in the API keys list. */
export const MCP_KEY_NAME = "MCP";

/** Whether /mcp answers this workspace's keys, and its live MCP key if it has one. */
export interface McpState {
  enabled: boolean;
  key: ApiKeySummary | null;
}

export async function mcpState(tx: ScopedTx, workspaceId: string): Promise<McpState> {
  const [ws] = await tx
    .select({ enabled: workspaces.mcpEnabled })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId));
  const keys = await listApiKeys(tx, workspaceId);
  return {
    enabled: ws?.enabled ?? false,
    key: keys.find((k) => k.purpose === "mcp" && k.revokedAt === null) ?? null,
  };
}

async function recordRevoked(tx: ScopedTx, keys: { id: string; label: string }[]): Promise<void> {
  const targets = keys.map((k) => ({ type: "api_key", ...k }));
  await recordAudit(tx, "api_key.revoked", targets, "revoked");
}

/** Turns /mcp on or off for the workspace. Already so, it changes nothing. */
async function setMcpEnabled(tx: ScopedTx, workspaceId: string, on: boolean): Promise<void> {
  const changed = await tx
    .update(workspaces)
    .set({ mcpEnabled: on })
    .where(and(eq(workspaces.id, workspaceId), eq(workspaces.mcpEnabled, !on)))
    .returning({ id: workspaces.id });
  if (changed.length > 0) {
    await recordAudit(tx, "settings.changed", null, on ? "mcp_on" : "mcp_off");
  }
}

async function revokeMcpKey(tx: ScopedTx, workspaceId: string): Promise<void> {
  const rows = await tx
    .update(apiKeys)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(apiKeys.workspaceId, workspaceId),
        eq(apiKeys.purpose, "mcp"),
        isNull(apiKeys.revokedAt),
      ),
    )
    .returning({ id: apiKeys.keyId, label: apiKeys.name });
  await recordRevoked(tx, rows);
}

/**
 * Turns MCP on and makes a new MCP key, revoking the one before it if there is one (so it also
 * regenerates). Returns the whole key, shown once, as createApiKey does.
 */
export async function turnOnMcp(
  tx: ScopedTx,
  workspaceId: string,
  key: Omit<NewApiKey, "name" | "purpose">,
): Promise<{ keyId: string; token: string }> {
  await revokeMcpKey(tx, workspaceId);
  await setMcpEnabled(tx, workspaceId, true);
  return createApiKey(tx, workspaceId, { ...key, name: MCP_KEY_NAME, purpose: "mcp" });
}

/**
 * Turns MCP off and revokes the MCP key. /mcp then turns away every key of the workspace; the
 * other keys keep working with /v1/query.
 */
export async function turnOffMcp(tx: ScopedTx, workspaceId: string): Promise<void> {
  await revokeMcpKey(tx, workspaceId);
  await setMcpEnabled(tx, workspaceId, false);
}
