// Target drafts as an engagement's page opens them (ADR 0037): the person's own open draft only,
// never another person's, workspace's or brand's, nor one on an engagement that's since archived;
// the form's fields as drafted; whether the person changed it before accepting; and what the
// metric did over its last complete period, beside the proposed value.
import { randomUUID } from "node:crypto";
import type { TargetDraft } from "@backcast/core";
import {
  asPerson,
  brands,
  connect,
  createAiDraft,
  memberships,
  users,
  withMember,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { createEngagement, updateEngagement } from "@backcast/goals";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  lastCompletePeriod,
  lastPeriodText,
  loadTargetDraft,
  sameTargetDraft,
  targetDraftValues,
} from "../lib/target-drafts.ts";
import type { NewTargetForm } from "../lib/target-save.ts";

const engagement = "6f1c1d1e-2a3b-4c5d-8e9f-0a1b2c3d4e5f";
const drafted: TargetDraft = {
  engagement_id: engagement,
  reads: "brand",
  metric_key: "spend@meta-ads",
  rule: "stay_below",
  period: "month",
  value: "9000",
  valid_from: "2026-12-01",
  visibility: "internal",
  primary: false,
};

describe("targetDraftValues", () => {
  it("fills the target form's own fields, ticking Primary only when drafted so", () => {
    expect(targetDraftValues(drafted)).toEqual({
      reads: "brand",
      metricKey: "spend@meta-ads",
      rule: "stay_below",
      period: "month",
      value: "9000",
      validFrom: "2026-12-01",
      visibility: "internal",
    });
    expect(targetDraftValues({ ...drafted, primary: true, visibility: "shared" })).toMatchObject({
      isPrimary: "yes",
      visibility: "shared",
    });
  });
});

describe("sameTargetDraft", () => {
  const form: NewTargetForm = {
    slug: "w",
    brandId: randomUUID(),
    engagementId: engagement,
    metricKey: "spend@meta-ads",
    rule: "stay_below",
    period: "month",
    value: "9000.00",
    validFrom: "2026-12-01",
    visibility: "internal",
    reads: "brand",
  };
  it("is the same for the value written another way, and changed for any field", () => {
    expect(sameTargetDraft(drafted, form)).toBe(true);
    expect(sameTargetDraft(drafted, { ...form, value: "9500" })).toBe(false);
    expect(sameTargetDraft(drafted, { ...form, visibility: "shared", confirmShare: "yes" })).toBe(
      false,
    );
    expect(sameTargetDraft(drafted, { ...form, isPrimary: "yes" })).toBe(false);
    expect(sameTargetDraft(drafted, { ...form, reads: "efforts" })).toBe(false);
    expect(sameTargetDraft(drafted, { ...form, period: "quarter" })).toBe(false);
  });
});

describe("lastCompletePeriod", () => {
  it("is the month before for a monthly or whole-run target, the quarter before for a quarterly", () => {
    expect(lastCompletePeriod("month", "2026-12-15")).toEqual({
      period: "month",
      asOf: "2026-11-30",
      words: "Last month",
    });
    expect(lastCompletePeriod("whole", "2026-01-03").asOf).toBe("2025-12-31");
    expect(lastCompletePeriod("quarter", "2026-12-15")).toEqual({
      period: "quarter",
      asOf: "2026-09-30",
      words: "Last quarter",
    });
    expect(lastCompletePeriod("quarter", "2026-01-01").asOf).toBe("2025-12-31");
  });
});

describe("lastPeriodText", () => {
  it("measures the drafted metric over the last complete period as a target would be", async () => {
    let asked: { period: string; asOf: string; value: string | null } | undefined;
    const text = await lastPeriodText(
      drafted,
      "2026-12-15",
      async (t, _versions, asOf) => {
        asked = { period: t.period, asOf, value: t.value };
        return {
          kind: "measured",
          span: { from: "2026-11-01", to: "2026-11-30" },
          measured: { from: "2026-11-01", to: "2026-11-30" },
          actual: "8200",
          value: "9000",
          cumulative: true,
          progress: { status: "met", expected: null },
        };
      },
      "USD",
      "en-US",
    );
    expect(asked).toEqual({ period: "month", asOf: "2026-11-30", value: "9000" });
    expect(text).toMatch(/^Last month: \$8,200(\.00)? of \$9,000, Nov 1\s–\s30\.$/);
  });

  it("says a whole-run target was measured over one month, and what isn't measured", async () => {
    const text = await lastPeriodText(
      { ...drafted, period: "whole" },
      "2026-12-15",
      async () => ({ kind: "unmeasured", reason: "no_source" }),
      "USD",
    );
    expect(text).toBe(
      "Last month: This metric has no source yet. It's judged over its whole run; this is one month.",
    );
  });
});

describe.runIf(adminUrl)("loadTargetDraft", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  const A = randomUUID();
  const B = randomUUID();
  const brand = randomUUID();
  const other = randomUUID();
  const brandB = randomUUID();
  const ana = randomUUID();
  const ben = randomUUID();
  let engagementId = "";

  /** Stores a target draft for `userId` on `brandId` in workspace `ws`. */
  const draft = (ws: string, userId: string, brandId: string, payload: TargetDraft) =>
    withMember(conn.tenant, userId, ws, (tx) =>
      asPerson(tx, userId, (p) =>
        createAiDraft(p, {
          workspaceId: ws,
          brandId,
          userId,
          kind: "target",
          payload,
          summary: "Keeps Meta's spend under budget",
          checks: { checked: 0, flagged: [] },
          origin: {
            source: "assistant",
            conversationId: null,
            provider: "openai_compatible",
            model: "test-model",
            promptVersion: "test",
          },
        }),
      ),
    );
  const load = (ws: string, userId: string, brandId: string, id: string) =>
    withMember(conn.tenant, userId, ws, (tx) => loadTargetDraft(tx, userId, brandId, id));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_target_drafts");
    conn = connect(db.appUrl, { max: 2 });
    for (const [id, email] of [
      [ana, "ana@example.com"],
      [ben, "ben@example.com"],
    ] as const) {
      await conn.tenant.withUser(id, (tx) => tx.insert(users).values({ id, email }));
    }
    for (const [ws, ids] of [
      [A, [brand, other]],
      [B, [brandB]],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: "w", slug: `td${ws.slice(0, 8)}` });
        await tx.insert(memberships).values([
          { workspaceId: ws, userId: ana, role: "owner" },
          { workspaceId: ws, userId: ben, role: "admin" },
        ]);
        for (const id of ids) {
          await tx.insert(brands).values({
            workspaceId: ws,
            id,
            name: "Brand",
            reportingTimeZone: "UTC",
            reportingCurrency: "USD",
          });
        }
      });
    }
    engagementId = await withMember(conn.tenant, ana, A, (tx) =>
      createEngagement(tx, { workspaceId: A, brandId: brand, name: "Q4 push" }),
    );
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("opens the person's own open draft on its brand, and no one else's", async () => {
    const id = await draft(A, ana, brand, { ...drafted, engagement_id: engagementId });
    expect(await load(A, ana, brand, id)).toMatchObject({
      id,
      summary: "Keeps Meta's spend under budget",
      by: "AI draft by test-model",
      draft: { engagement_id: engagementId, visibility: "internal" },
    });
    // Another person in the workspace, another brand, another workspace: gone.
    expect(await load(A, ben, brand, id)).toBe("gone");
    expect(await load(A, ana, other, id)).toBe("gone");
    expect(await load(B, ana, brandB, id)).toBe("gone");
  });

  it("is gone on an archived engagement or one that isn't the brand's", async () => {
    const id = await draft(A, ana, brand, { ...drafted, engagement_id: engagementId });
    await withMember(conn.tenant, ana, A, (tx) =>
      updateEngagement(tx, brand, engagementId, { status: "archived" }),
    );
    expect(await load(A, ana, brand, id)).toBe("gone");
    await withMember(conn.tenant, ana, A, (tx) =>
      updateEngagement(tx, brand, engagementId, { status: "active" }),
    );
    expect(await load(A, ana, brand, id)).not.toBe("gone");
    const stray = await draft(A, ana, brand, drafted);
    expect(await load(A, ana, brand, stray)).toBe("gone");
  });
});
