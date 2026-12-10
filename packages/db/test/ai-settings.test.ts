// The AI assistant's tables (migration 0040, ADR 0024): the provider key sealed at rest, never read
// back with the settings, bound to its provider and base URL, and invisible to other workspaces;
// conversations private to the person who had them, even from owners, and gone when they leave.
import { randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  aiConversations,
  aiMessages,
  aiSettings,
  aiUsage,
  brands,
  canKeepKey,
  connect,
  envMasterKeyring,
  getAiSettings,
  memberships,
  openAiKey,
  removeAiSettings,
  saveAiSettings,
  users,
  Vault,
  workspaces,
  type AiSettingsInput,
  type Connection,
  type ScopedTx,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const owner = randomUUID();
const member = randomUUID();
const brandA = randomUUID();
const KEY = "sk-not-a-real-key-" + randomUUID();
/** The settings A's key is saved for, and B's keyless local endpoint. */
const SAVED = { provider: "anthropic" as const, baseUrl: null };
const LOCAL = { provider: "openai_compatible" as const, baseUrl: "http://localhost:11434/v1" };

const input = (over: Partial<AiSettingsInput> = {}): AiSettingsInput => ({
  provider: "anthropic",
  model: "a-model",
  baseUrl: null,
  key: { set: KEY },
  monthlyTokenLimit: null,
  updatedBy: owner,
  ...over,
});

describe.runIf(adminUrl)("AI settings and conversations", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let vault: Vault;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_ai_settings");
    conn = connect(db.appUrl, { max: 4 });
    vault = new Vault(
      envMasterKeyring({ BACKCAST_MASTER_KEY: randomBytes(32).toString("base64") }),
    );
    for (const [id, email] of [
      [owner, "owner@example.com"],
      [member, "member@example.com"],
    ] as const) {
      await conn.tenant.withUser(id, (tx) => tx.insert(users).values({ id, email }));
    }
    for (const ws of [A, B]) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: "w", slug: `ai${ws.slice(0, 8)}` });
        await tx.insert(memberships).values([
          { workspaceId: ws, userId: owner, role: "owner" },
          { workspaceId: ws, userId: member, role: "member" },
        ]);
      });
    }
    await conn.tenant.withWorkspace(A, (tx) =>
      tx.insert(brands).values({
        workspaceId: A,
        id: brandA,
        name: "Brand",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      }),
    );
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(A, fn);

  it("seals the key, reads settings without it, and opens it on the server", async () => {
    expect(await inA((tx) => saveAiSettings(tx, vault, A, input()))).toEqual({ ok: true });

    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    try {
      const { rows } = await admin.query<{ sealed_key: string }>(
        "select sealed_key from ai_settings where workspace_id = $1",
        [A],
      );
      expect(rows[0]?.sealed_key).toMatch(/^tv1\./);
      expect(rows[0]?.sealed_key).not.toContain(KEY);
    } finally {
      await admin.end();
    }

    const settings = await inA((tx) => getAiSettings(tx, A));
    expect(settings).toMatchObject({ provider: "anthropic", model: "a-model", hasKey: true });
    expect(JSON.stringify(settings)).not.toContain(KEY);
    expect(Object.keys(settings ?? {})).not.toContain("sealedKey");

    const opened = await inA((tx) => openAiKey(tx, vault, A, SAVED));
    expect(opened?.reveal()).toBe(KEY);
    // The Secret never prints itself.
    expect(String(opened)).toBe("[redacted]");
    expect(JSON.stringify({ opened })).not.toContain(KEY);
  });

  it("keeps the saved key only while the provider and base URL stay the same", async () => {
    expect(
      await inA((tx) => saveAiSettings(tx, vault, A, input({ model: "other", key: "keep" }))),
    ).toEqual({ ok: true });
    expect((await inA((tx) => openAiKey(tx, vault, A, SAVED)))?.reveal()).toBe(KEY);

    // Pointing the saved key at another server, or another provider, needs the key again.
    for (const changed of [
      { baseUrl: "https://gateway.example.com/v1" },
      { provider: "openai" as const },
    ]) {
      expect(
        await inA((tx) => saveAiSettings(tx, vault, A, input({ ...changed, key: "keep" }))),
      ).toEqual({ ok: false, reason: "key_needed" });
    }
    expect(canKeepKey(null, { provider: "anthropic", baseUrl: null })).toBe(false);
    // Nothing changed by the refusals.
    expect(await inA((tx) => getAiSettings(tx, A))).toMatchObject({
      provider: "anthropic",
      model: "other",
      baseUrl: null,
    });
  });

  it("binds the sealed key to its provider and base URL", async () => {
    // Moving the ciphertext onto other settings by any path, here as the superuser, fails to open.
    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    try {
      await admin.query(
        "update ai_settings set base_url = 'https://elsewhere.example.com' where workspace_id = $1",
        [A],
      );
    } finally {
      await admin.end();
    }
    const moved = { provider: "anthropic" as const, baseUrl: "https://elsewhere.example.com" };
    await expect(inA((tx) => openAiKey(tx, vault, A, moved))).rejects.toThrow();
    // Asked for the settings it was saved for, it sees the row no longer matches and opens nothing.
    expect(await inA((tx) => openAiKey(tx, vault, A, SAVED))).toBeNull();
    await inA((tx) => saveAiSettings(tx, vault, A, input()));
  });

  it("opens the key only for the provider and base URL the caller checked", async () => {
    // Settings that changed after a caller checked them never send the new key to the old place.
    for (const expected of [
      { provider: "openai_compatible" as const, baseUrl: "https://attacker.example.com/v1" },
      { provider: "openai" as const, baseUrl: null },
      { provider: "anthropic" as const, baseUrl: "https://gateway.example.com/v1" },
    ]) {
      expect(await inA((tx) => openAiKey(tx, vault, A, expected))).toBeNull();
    }
    expect((await inA((tx) => openAiKey(tx, vault, A, SAVED)))?.reveal()).toBe(KEY);
  });

  it("needs a key for a named provider, and none for an OpenAI-compatible endpoint", async () => {
    expect(await inA((tx) => saveAiSettings(tx, vault, A, input({ key: "none" })))).toEqual({
      ok: false,
      reason: "key_required",
    });
    const local = input({
      provider: "openai_compatible",
      baseUrl: "http://localhost:11434/v1",
      key: "none",
    });
    expect(await conn.tenant.withWorkspace(B, (tx) => saveAiSettings(tx, vault, B, local))).toEqual(
      { ok: true },
    );
    expect(await conn.tenant.withWorkspace(B, (tx) => openAiKey(tx, vault, B, LOCAL))).toBeNull();
    // The database refuses an OpenAI-compatible endpoint without its address.
    await expect(
      conn.tenant.withWorkspace(B, (tx) =>
        tx.update(aiSettings).set({ baseUrl: null }).where(eq(aiSettings.workspaceId, B)),
      ),
    ).rejects.toThrow();
  });

  it("never shows one workspace's settings or usage to another", async () => {
    const fromB = await conn.tenant.withWorkspace(B, (tx) => tx.select().from(aiSettings));
    expect(fromB.map((r) => r.workspaceId)).toEqual([B]);
    expect(await conn.tenant.withWorkspace(B, (tx) => getAiSettings(tx, A))).toBeNull();
    expect(await conn.tenant.withWorkspace(B, (tx) => openAiKey(tx, vault, A, SAVED))).toBeNull();
    expect(await conn.tenant.withWorkspace(B, (tx) => removeAiSettings(tx, A))).toBe(false);
    // Writing a row for another workspace is refused by the policy.
    await expect(
      conn.tenant.withWorkspace(B, (tx) =>
        tx.insert(aiUsage).values({
          workspaceId: A,
          id: randomUUID(),
          provider: "anthropic",
          model: "m",
          outcome: "answered",
        }),
      ),
    ).rejects.toThrow();
    await inA((tx) =>
      tx.insert(aiUsage).values({
        workspaceId: A,
        id: randomUUID(),
        userId: owner,
        brandId: brandA,
        provider: "anthropic",
        model: "m",
        inputTokens: 10,
        outputTokens: 5,
        outcome: "answered",
      }),
    );
    expect(await conn.tenant.withWorkspace(B, (tx) => tx.select().from(aiUsage))).toEqual([]);
    expect(await inA((tx) => tx.select().from(aiUsage))).toHaveLength(1);
  });

  it("lets the app fill in a usage row's counts, but not move it or change who asked", async () => {
    const [row] = await inA((tx) => tx.select().from(aiUsage));
    const id = row?.id as string;
    await inA((tx) =>
      tx
        .update(aiUsage)
        .set({ inputTokens: 99, outputTokens: 9, tools: ["compute"], outcome: "stopped" })
        .where(eq(aiUsage.id, id)),
    );
    expect((await inA((tx) => tx.select().from(aiUsage)))[0]).toMatchObject({
      inputTokens: 99,
      outcome: "stopped",
    });
    // Another workspace can't fill in A's row: RLS shows it no row to change.
    await conn.tenant.withWorkspace(B, (tx) =>
      tx.update(aiUsage).set({ inputTokens: 0 }).where(eq(aiUsage.id, id)),
    );
    expect((await inA((tx) => tx.select().from(aiUsage)))[0]?.inputTokens).toBe(99);
    for (const change of [
      { userId: member },
      { brandId: null },
      { createdAt: new Date(0) },
      { workspaceId: B },
      { provider: "openai" },
    ]) {
      await expect(
        inA((tx) => tx.update(aiUsage).set(change).where(eq(aiUsage.id, id))),
      ).rejects.toThrow();
    }
    // Nor delete it: only the system role does.
    await expect(inA((tx) => tx.delete(aiUsage).where(eq(aiUsage.id, id)))).rejects.toThrow();
  });

  it("keeps each person's conversations private, even from owners", async () => {
    const conversation = randomUUID();
    await conn.tenant.withWorkspaceUser(A, member, async (tx) => {
      await tx.insert(aiConversations).values({
        workspaceId: A,
        id: conversation,
        userId: member,
        brandId: brandA,
        title: "Spend last month",
      });
      await tx.insert(aiMessages).values({
        workspaceId: A,
        id: randomUUID(),
        conversationId: conversation,
        userId: member,
        role: "user",
        content: "How was spend last month?",
      });
    });
    const mine = await conn.tenant.withWorkspaceUser(A, member, (tx) =>
      tx.select().from(aiMessages),
    );
    expect(mine).toHaveLength(1);

    // The owner, in the same workspace, sees none of it.
    for (const table of [aiConversations, aiMessages]) {
      expect(
        await conn.tenant.withWorkspaceUser(A, owner, (tx) => tx.select().from(table)),
      ).toEqual([]);
      // Nor does a workspace-only scope with no person set.
      expect(await inA((tx) => tx.select().from(table))).toEqual([]);
      // Nor the same person from another workspace.
      expect(
        await conn.tenant.withWorkspaceUser(B, member, (tx) => tx.select().from(table)),
      ).toEqual([]);
    }
    // Nobody can write a conversation as someone else.
    await expect(
      conn.tenant.withWorkspaceUser(A, owner, (tx) =>
        tx.insert(aiConversations).values({
          workspaceId: A,
          id: randomUUID(),
          userId: member,
          brandId: brandA,
          title: "Not mine",
        }),
      ),
    ).rejects.toThrow();
  });

  it("deletes a person's conversations when they leave the workspace", async () => {
    // Delete only the member's membership, as removing a member does.
    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    try {
      await admin.query("delete from memberships where workspace_id = $1 and user_id = $2", [
        A,
        member,
      ]);
      const { rows } = await admin.query<{ n: string }>(
        "select (select count(*) from ai_conversations where workspace_id = $1) + (select count(*) from ai_messages where workspace_id = $1) as n",
        [A],
      );
      expect(Number(rows[0]?.n)).toBe(0);
    } finally {
      await admin.end();
    }
  });
});
