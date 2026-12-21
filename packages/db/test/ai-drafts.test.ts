// The assistant's drafts (ADR 0037): an open draft is its person's alone, owners included; an
// accepted one is the workspace's record; nothing crosses workspaces; only the system role expires
// and deletes them.
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  acceptAiDraft,
  aiDrafts,
  asPerson,
  brands,
  connect,
  createAiDraft,
  discardAiDraft,
  getAiDraft,
  listOpenAiDrafts,
  memberships,
  openAiDraft,
  systemDatabase,
  users,
  workspaces,
  type Connection,
  type NewAiDraft,
  type ScopedTx,
  type SystemDatabase,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const ana = randomUUID();
const ben = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();

const payload = {
  key: "paid_cpo",
  label: "Paid cost per order",
  unit: "currency" as const,
  direction: "down" as const,
  definition: {
    kind: "calculated" as const,
    op: "divide" as const,
    left: { kind: "metric" as const, key: "spend@meta-ads" },
    right: { kind: "metric" as const, key: "orders@shopify" },
  },
};

const draft = (ws: string, brandId: string, userId: string): NewAiDraft<"custom_metric"> => ({
  workspaceId: ws,
  brandId,
  userId,
  kind: "custom_metric",
  payload,
  summary: "Cost per order from Meta spend and Shopify orders.",
  checks: { checked: 0, flagged: [] },
  origin: {
    source: "assistant",
    conversationId: null,
    provider: "anthropic",
    model: "a-model",
    promptVersion: "v1",
  },
});

describe.runIf(adminUrl)("AI drafts", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let system: SystemDatabase;
  const as = <T>(ws: string, user: string, fn: (tx: ScopedTx) => Promise<T>) =>
    conn.tenant.withWorkspaceUser(ws, user, fn);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_ai_drafts");
    conn = connect(db.appUrl, { max: 4 });
    system = systemDatabase(db.systemUrl);
    for (const [id, email] of [
      [ana, "ana@example.com"],
      [ben, "ben@example.com"],
    ] as const) {
      await conn.tenant.withUser(id, (tx) => tx.insert(users).values({ id, email }));
    }
    for (const [ws, brand] of [
      [A, brandA],
      [B, brandB],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: "w", slug: `aid${ws.slice(0, 8)}` });
        await tx.insert(memberships).values([
          { workspaceId: ws, userId: ana, role: "owner" },
          { workspaceId: ws, userId: ben, role: "admin" },
        ]);
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: "Brand",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
      });
    }
  }, 120_000);

  afterAll(async () => {
    await system?.close();
    await conn?.close();
    await db?.drop();
  });

  it("shows an open draft only to its person, owners included, and never in another workspace", async () => {
    const id = await as(A, ben, (tx) => createAiDraft(tx, draft(A, brandA, ben)));
    const mine = await as(A, ben, (tx) => getAiDraft(tx, id));
    expect(mine).toMatchObject({
      kind: "custom_metric",
      status: "open",
      payload,
      model: "a-model",
    });
    expect(await as(A, ana, (tx) => getAiDraft(tx, id))).toBeNull();
    // Without a person, as an editor's action runs, nothing is seen until asPerson names them.
    expect(await conn.tenant.withWorkspace(A, (tx) => getAiDraft(tx, id))).toBeNull();
    expect(
      await conn.tenant.withWorkspace(A, (tx) => asPerson(tx, ben, (p) => getAiDraft(p, id))),
    ).not.toBeNull();
    expect(await as(B, ben, (tx) => getAiDraft(tx, id))).toBeNull();
    expect(
      (await as(A, ben, (tx) => listOpenAiDrafts(tx, { userId: ben, brandId: brandA }))).map(
        (d) => d.id,
      ),
    ).toContain(id);
  });

  it("refuses a draft made for someone else, or one whose payload its editor would refuse", async () => {
    await expect(as(A, ana, (tx) => createAiDraft(tx, draft(A, brandA, ben)))).rejects.toThrow();
    await expect(
      as(A, ben, (tx) =>
        createAiDraft(tx, { ...draft(A, brandA, ben), payload: { ...payload, key: "Bad Key" } }),
      ),
    ).rejects.toThrow();
    // Another workspace's brand can't be named: the foreign key is the workspace's own.
    await expect(as(A, ben, (tx) => createAiDraft(tx, draft(A, brandB, ben)))).rejects.toThrow();
  });

  it("opens only the person's open draft of the kind on the brand", async () => {
    const id = await as(A, ben, (tx) => createAiDraft(tx, draft(A, brandA, ben)));
    const open = (userId: string, brandId: string) =>
      as(A, userId, (tx) => openAiDraft(tx, id, { userId, brandId, kind: "custom_metric" }));
    expect(await open(ben, brandA)).not.toBeNull();
    expect(await open(ana, brandA)).toBeNull();
    expect(await open(ben, randomUUID())).toBeNull();
    // Past its time it reads as expired, before the sweep marks it.
    const later = new Date(Date.now() + 15 * 86_400_000);
    expect((await as(A, ben, (tx) => getAiDraft(tx, id, later)))?.status).toBe("expired");
    expect(
      await as(A, ben, (tx) =>
        openAiDraft(tx, id, { userId: ben, brandId: brandA, kind: "custom_metric", now: later }),
      ),
    ).toBeNull();
  });

  it("keeps a change's subject: what it changes and the updated_at it was drafted against", async () => {
    const subject = { id: randomUUID(), seen: new Date("2026-12-10T09:30:00.123Z") };
    const id = await as(A, ben, (tx) => createAiDraft(tx, { ...draft(A, brandA, ben), subject }));
    expect(await as(A, ben, (tx) => getAiDraft(tx, id))).toMatchObject({
      subjectId: subject.id,
      subjectSeen: subject.seen,
    });
    const plain = await as(A, ben, (tx) => createAiDraft(tx, draft(A, brandA, ben)));
    expect(await as(A, ben, (tx) => getAiDraft(tx, plain))).toMatchObject({
      subjectId: null,
      subjectSeen: null,
    });
  });

  it("accepts once, by its person, and the accepted draft is the workspace's to read", async () => {
    const id = await as(A, ben, (tx) => createAiDraft(tx, draft(A, brandA, ben)));
    const result = randomUUID();
    const accept = (userId: string) =>
      as(A, userId, (tx) => acceptAiDraft(tx, id, { userId, resultId: result, edited: true }));
    expect(await accept(ana)).toBe(false);
    expect(await accept(ben)).toBe(true);
    expect(await accept(ben)).toBe(false);
    expect(await as(A, ana, (tx) => getAiDraft(tx, id))).toMatchObject({
      status: "accepted",
      resultId: result,
      edited: true,
    });
    expect(await as(B, ana, (tx) => getAiDraft(tx, id))).toBeNull();
    // Nobody but its person changes it, even accepted.
    await as(A, ana, (tx) =>
      tx
        .update(aiDrafts)
        .set({ summary: "changed" })
        .where(sql`id = ${id}`),
    ).catch(() => undefined);
    expect((await as(A, ben, (tx) => getAiDraft(tx, id)))?.summary).not.toBe("changed");
  });

  it("discards only the person's open draft, and the app can't delete one", async () => {
    const id = await as(A, ben, (tx) => createAiDraft(tx, draft(A, brandA, ben)));
    expect(await as(A, ana, (tx) => discardAiDraft(tx, id, ana))).toBe(false);
    expect(await as(A, ben, (tx) => discardAiDraft(tx, id, ben))).toBe(true);
    expect((await as(A, ben, (tx) => getAiDraft(tx, id)))?.status).toBe("discarded");
    expect(await as(A, ben, (tx) => discardAiDraft(tx, id, ben))).toBe(false);
    await expect(as(A, ben, (tx) => tx.delete(aiDrafts).where(sql`id = ${id}`))).rejects.toThrow();
  });

  it("expires open drafts past their time and deletes old resolved ones, keeping accepted ones", async () => {
    const open = await as(B, ana, (tx) => createAiDraft(tx, draft(B, brandB, ana)));
    const gone = await as(B, ana, (tx) => createAiDraft(tx, draft(B, brandB, ana)));
    const kept = await as(B, ana, (tx) => createAiDraft(tx, draft(B, brandB, ana)));
    await as(B, ana, (tx) => discardAiDraft(tx, gone, ana));
    await as(B, ana, (tx) =>
      acceptAiDraft(tx, kept, { userId: ana, resultId: randomUUID(), edited: false }),
    );
    // Fifteen days on, the open one expires; the discarded one waits its thirty days.
    const first = await system.sweepAiDrafts(new Date(Date.now() + 15 * 86_400_000));
    expect(first.expired).toBeGreaterThanOrEqual(1);
    expect((await as(B, ana, (tx) => getAiDraft(tx, open)))?.status).toBe("expired");
    expect(await as(B, ana, (tx) => getAiDraft(tx, gone))).not.toBeNull();
    // Fifty days on, both are gone; the accepted one stays.
    const second = await system.sweepAiDrafts(new Date(Date.now() + 50 * 86_400_000));
    expect(second.deleted).toBeGreaterThanOrEqual(2);
    expect(await as(B, ana, (tx) => getAiDraft(tx, open))).toBeNull();
    expect(await as(B, ana, (tx) => getAiDraft(tx, gone))).toBeNull();
    expect((await as(B, ana, (tx) => getAiDraft(tx, kept)))?.status).toBe("accepted");
  });

  it("goes with the person's membership", async () => {
    const id = await as(B, ben, (tx) => createAiDraft(tx, draft(B, brandB, ben)));
    await conn.tenant.withWorkspace(B, (tx) =>
      tx.delete(memberships).where(sql`workspace_id = ${B} and user_id = ${ben}`),
    );
    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    try {
      const { rows } = await admin.query("select count(*)::int as n from ai_drafts where id = $1", [
        id,
      ]);
      expect(rows[0]).toEqual({ n: 0 });
    } finally {
      await admin.end();
    }
  });
});
