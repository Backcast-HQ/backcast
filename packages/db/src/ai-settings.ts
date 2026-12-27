// A workspace's AI provider settings (migration 0040, ADR 0024), through the RLS-scoped
// transaction. Run each inside withWorkspace. Reading the settings never reads the key; only
// openAiKey does, for the server to call the provider.
import type { Secret } from "@backcast/core";
import { eq } from "drizzle-orm";
import { aiSettings, type AiProvider } from "./schema/ai.ts";
import type { Vault } from "./secrets/vault.ts";
import { recordAudit } from "./audit.ts";
import type { ScopedTx } from "./tenant.ts";

/**
 * The vault binds the key to its workspace and to this context, which names the provider and base
 * URL: a key copied onto other settings (a base URL someone controls) fails to open.
 */
export const aiKeyContext = (workspaceId: string, provider: AiProvider, baseUrl: string | null) =>
  `ai_settings:${workspaceId}:key:${provider}:${baseUrl ?? ""}`;

/** The settings as anyone may see them: never the key, only whether one is saved. */
export interface AiSettings {
  provider: AiProvider;
  model: string;
  baseUrl: string | null;
  hasKey: boolean;
  monthlyTokenLimit: number | null;
  updatedBy: string | null;
  updatedAt: Date;
}

export interface AiSettingsInput {
  provider: AiProvider;
  model: string;
  baseUrl: string | null;
  /**
   * A new key; `keep` keeps the saved one, which is only allowed when the provider and base URL
   * are unchanged; `none` saves no key (an OpenAI-compatible endpoint that needs none).
   */
  key: { set: string } | "keep" | "none";
  monthlyTokenLimit: number | null;
  /** A member of the workspace. */
  updatedBy: string;
}

export type SaveAiSettingsOutcome =
  | { ok: true }
  | {
      ok: false;
      /**
       * key_needed: the provider or base URL changed (or nothing was saved), so the key must be
       * typed again. key_required: this provider needs a key.
       */
      reason: "key_needed" | "key_required";
    };

const view = {
  provider: aiSettings.provider,
  model: aiSettings.model,
  baseUrl: aiSettings.baseUrl,
  sealedKey: aiSettings.sealedKey,
  monthlyTokenLimit: aiSettings.monthlyTokenLimit,
  updatedBy: aiSettings.updatedBy,
  updatedAt: aiSettings.updatedAt,
};

async function row(tx: ScopedTx, workspaceId: string) {
  const [found] = await tx
    .select(view)
    .from(aiSettings)
    .where(eq(aiSettings.workspaceId, workspaceId));
  return found;
}

/** The workspace's settings, without the key, or null when the assistant isn't set up. */
export async function getAiSettings(tx: ScopedTx, workspaceId: string): Promise<AiSettings | null> {
  const found = await row(tx, workspaceId);
  if (!found) return null;
  const { sealedKey, ...rest } = found;
  return { ...rest, hasKey: sealedKey !== null };
}

/** Whether a saved key may be kept for these settings: only on the same provider and base URL. */
export function canKeepKey(
  saved: Pick<AiSettings, "provider" | "baseUrl" | "hasKey"> | null,
  next: { provider: AiProvider; baseUrl: string | null },
): boolean {
  return (
    saved !== null &&
    saved.hasKey &&
    saved.provider === next.provider &&
    saved.baseUrl === next.baseUrl
  );
}

/** Saves the workspace's settings, sealing a new key. */
export async function saveAiSettings(
  tx: ScopedTx,
  vault: Vault,
  workspaceId: string,
  input: AiSettingsInput,
): Promise<SaveAiSettingsOutcome> {
  const saved = await row(tx, workspaceId);
  let sealedKey: string | null;
  if (input.key === "keep") {
    const keep = saved ? canKeepKey({ ...saved, hasKey: saved.sealedKey !== null }, input) : false;
    if (!keep || !saved) return { ok: false, reason: "key_needed" };
    sealedKey = saved.sealedKey;
  } else if (input.key === "none") {
    if (input.provider !== "openai_compatible") return { ok: false, reason: "key_required" };
    sealedKey = null;
  } else {
    sealedKey = await vault.encrypt(
      tx,
      input.key.set,
      aiKeyContext(workspaceId, input.provider, input.baseUrl),
    );
  }
  const values = {
    provider: input.provider,
    model: input.model,
    baseUrl: input.baseUrl,
    sealedKey,
    monthlyTokenLimit: input.monthlyTokenLimit,
    updatedBy: input.updatedBy,
    updatedAt: new Date(),
  };
  await tx
    .insert(aiSettings)
    .values({ workspaceId, ...values })
    .onConflictDoUpdate({ target: aiSettings.workspaceId, set: values });
  await recordAudit(tx, "ai_settings.changed", {
    type: "ai_provider",
    id: input.provider,
    label: input.model,
  });
  return { ok: true };
}

/** Turns the assistant off: removes the settings and the key with them. */
export async function removeAiSettings(tx: ScopedTx, workspaceId: string): Promise<boolean> {
  const gone = await tx
    .delete(aiSettings)
    .where(eq(aiSettings.workspaceId, workspaceId))
    .returning({ provider: aiSettings.provider, model: aiSettings.model });
  const targets = gone.map((g) => ({ type: "ai_provider", id: g.provider, label: g.model }));
  await recordAudit(tx, "ai_settings.removed", targets);
  return gone.length > 0;
}

/**
 * The saved key, for the server to call `expected`'s provider and base URL with, as a Secret that
 * logs as `[redacted]`. Null when none is saved, or when the saved settings name another provider
 * or base URL than the caller checked: they may have changed since, and a key is only ever sent
 * where it was saved for. It's opened under `expected`'s context, so a row changed underneath
 * fails closed too.
 */
export async function openAiKey(
  tx: ScopedTx,
  vault: Vault,
  workspaceId: string,
  expected: { provider: AiProvider; baseUrl: string | null },
): Promise<Secret | null> {
  const found = await row(tx, workspaceId);
  if (!found?.sealedKey) return null;
  if (found.provider !== expected.provider || found.baseUrl !== expected.baseUrl) return null;
  return vault.decrypt(
    tx,
    found.sealedKey,
    aiKeyContext(workspaceId, expected.provider, expected.baseUrl),
  );
}
