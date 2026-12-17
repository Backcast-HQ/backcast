// A target's change log (ADR 0042, migration 0084): a member's entries and Backcast's, each in its
// own workspace. The move to sources that wrote Backcast's is gone (ADR 0045); what it wrote stays.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  engagements,
  listTargetChanges,
  memberships,
  recordTargetChange,
  targets,
  users,
  workspaces,
  type Connection,
  type ScopedTx,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const userA = randomUUID();
const userB = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();
const engagementA = randomUUID();
const targetA = randomUUID();

describe.runIf(adminUrl)("a target's change log", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(A, fn);
  const inB = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(B, fn);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_target_changes");
    conn = connect(db.appUrl, { max: 4 });
    for (const [user, email] of [
      [userA, "a@example.com"],
      [userB, "b@example.com"],
    ] as const) {
      await conn.tenant.withUser(user, (tx) => tx.insert(users).values({ id: user, email }));
    }
    for (const [ws, slug, brand, user] of [
      [A, "alpha", brandA, userA],
      [B, "bravo", brandB, userB],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: slug,
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(memberships).values({ workspaceId: ws, userId: user, role: "admin" });
      });
    }
    await inA(async (tx) => {
      await tx
        .insert(engagements)
        .values({ workspaceId: A, id: engagementA, brandId: brandA, name: "Spring" });
      await tx.insert(targets).values({
        workspaceId: A,
        id: targetA,
        brandId: brandA,
        engagementId: engagementA,
        metricKey: "spend@meta-ads",
        rule: "stay_below",
        period: "month",
        reads: "brand",
      });
    });
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("keeps a target's change log, a member's and Backcast's, for its own workspace only", async () => {
    await inA(async (tx) => {
      await recordTargetChange(tx, {
        targetId: targetA,
        detail: { action: "source", from: "spend", to: "spend@meta-ads" },
        by: null,
      });
      await recordTargetChange(tx, {
        targetId: targetA,
        detail: { action: "blend", from: "spend@meta-ads", to: "blend.total_ad_spend" },
        by: userA,
      });
    });
    const log = await inA((tx) => listTargetChanges(tx, brandA));
    expect(log.get(targetA)).toMatchObject([
      { detail: { action: "source" }, changedBy: null, byBackcast: true },
      { detail: { action: "blend" }, changedBy: "a@example.com", byBackcast: false },
    ]);
    expect((await inB((tx) => listTargetChanges(tx, brandA))).size).toBe(0);
    // Another workspace can't write into A's targets' logs: the foreign key finds no target.
    await expect(
      inB((tx) =>
        recordTargetChange(tx, {
          targetId: targetA,
          detail: { action: "effort", metric: "spend", sources: ["meta-ads", "google-ads"] },
          by: null,
        }),
      ),
    ).rejects.toThrow();
    // A detail that isn't one is never written.
    await expect(
      inA((tx) =>
        recordTargetChange(tx, {
          targetId: targetA,
          detail: { action: "waiting", metric: "Spend", sources: [], offer: null },
          by: null,
        }),
      ),
    ).rejects.toThrow();
  });
});
