// Affiliate facts (migration 0116, ADR 0056): tenant isolation on all three tables, one row per
// key, states and currencies to the ADR's lists, restatement by delete and insert only, the partner
// dimension's rename, and the cascade when a connection goes. Every name and number is made up.
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  affiliateActionDaily,
  affiliateClickDaily,
  affiliatePartners,
  brands,
  connect,
  connections,
  postgresError,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const conns = { [A]: randomUUID(), [B]: randomUUID() };
const brandOf = { [A]: randomUUID(), [B]: randomUUID() };
const run = randomUUID();

async function failure(promise: Promise<unknown>) {
  return postgresError(
    await promise.then(
      () => undefined,
      (e: unknown) => e,
    ),
  );
}

const actionRow = (ws: string, over: Partial<typeof affiliateActionDaily.$inferInsert> = {}) => ({
  workspaceId: ws,
  connectionId: conns[ws] ?? "",
  date: "2026-02-10",
  partnerId: "100001",
  state: "pending" as const,
  currency: "USD",
  sourceTz: "America/Denver",
  actions: 3,
  saleAmount: "240.500000",
  commission: "24.050000",
  runId: run,
  ...over,
});
const clickRow = (ws: string, over: Partial<typeof affiliateClickDaily.$inferInsert> = {}) => ({
  workspaceId: ws,
  connectionId: conns[ws] ?? "",
  date: "2026-02-10",
  partnerId: "100001",
  sourceTz: "America/Denver",
  clicks: 120,
  runId: run,
  ...over,
});
const partnerRow = (ws: string, over: Partial<typeof affiliatePartners.$inferInsert> = {}) => ({
  workspaceId: ws,
  connectionId: conns[ws] ?? "",
  partnerId: "100001",
  name: "Example Coupons",
  runId: run,
  ...over,
});

describe.runIf(adminUrl)("wh affiliate results", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let raw: pg.Client;
  const asA = (fn: Parameters<typeof conn.tenant.withWorkspace<unknown>>[1]) =>
    failure(conn.tenant.withWorkspace(A, fn));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_affiliate");
    conn = connect(db.appUrl, { max: 4 });
    raw = new pg.Client({ connectionString: db.appUrl });
    await raw.connect();
    for (const [ws, slug] of [
      [A, "alpha"],
      [B, "bravo"],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brandOf[ws] ?? "",
          name: slug,
          reportingTimeZone: "America/Denver",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: conns[ws] ?? "",
          brandId: brandOf[ws] ?? "",
          provider: "impact",
          externalAccountId: `IR${slug}`,
          name: slug,
        });
        for (const t of ["wh.affiliate_action_daily", "wh.affiliate_click_daily"]) {
          await tx.execute(
            sql`select ensure_month_partitions(${t}::regclass, '2026-01-01', '2026-06-30')`,
          );
        }
        await tx.insert(affiliateActionDaily).values(actionRow(ws));
        await tx.insert(affiliateClickDaily).values(clickRow(ws));
        await tx.insert(affiliatePartners).values(partnerRow(ws));
      });
    }
  });

  afterAll(async () => {
    await raw?.end();
    await conn?.close();
    await db?.drop();
  });

  it("shows a workspace only its own rows in every table, and nothing with no workspace set", async () => {
    for (const table of [affiliateActionDaily, affiliateClickDaily, affiliatePartners]) {
      const rows = await conn.tenant.withWorkspace(A, (tx) =>
        tx.selectDistinct({ ws: table.workspaceId }).from(table),
      );
      expect(rows).toEqual([{ ws: A }]);
    }
    for (const t of [
      "wh.affiliate_action_daily",
      "wh.affiliate_click_daily",
      "wh.affiliate_partners",
    ]) {
      expect((await raw.query(`select * from ${t}`)).rows).toEqual([]);
    }
  });

  it("refuses writes into another workspace or onto its connection", async () => {
    expect(
      (
        await asA((tx) =>
          tx.insert(affiliateActionDaily).values(actionRow(B, { date: "2026-02-11" })),
        )
      )?.code,
    ).toBe("42501");
    expect(
      (
        await asA((tx) =>
          tx
            .insert(affiliateClickDaily)
            .values(clickRow(A, { connectionId: conns[B] ?? "", date: "2026-02-11" })),
        )
      )?.code,
    ).toBe("23503");
    expect(
      (
        await asA((tx) =>
          tx.insert(affiliatePartners).values(partnerRow(B, { partnerId: "100009" })),
        )
      )?.code,
    ).toBe("42501");
    const gone = await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .delete(affiliateActionDaily)
        .where(eq(affiliateActionDaily.connectionId, conns[B] ?? ""))
        .returning(),
    );
    expect(gone).toEqual([]);
  });

  it("keeps one row per day, partner, state and currency", async () => {
    expect((await asA((tx) => tx.insert(affiliateActionDaily).values(actionRow(A))))?.code).toBe(
      "23505",
    );
    expect((await asA((tx) => tx.insert(affiliateClickDaily).values(clickRow(A))))?.code).toBe(
      "23505",
    );
    expect((await asA((tx) => tx.insert(affiliatePartners).values(partnerRow(A))))?.code).toBe(
      "23505",
    );
    // Another state, or another campaign's currency, is its own row.
    expect(
      await asA((tx) =>
        tx
          .insert(affiliateActionDaily)
          .values([
            actionRow(A, { state: "approved" }),
            actionRow(A, { state: "reversed" }),
            actionRow(A, { currency: "CAD" }),
          ]),
      ),
    ).toBeUndefined();
  });

  it("refuses rows the ADR doesn't allow", async () => {
    const badActions: Partial<typeof affiliateActionDaily.$inferInsert>[] = [
      { actions: 0 },
      { state: "declined" as "pending" },
      { currency: "usd" },
      { partnerId: "" },
      { partnerId: "x".repeat(101) },
      { sourceTz: "Mars/Olympus" },
    ];
    for (const over of badActions) {
      expect(
        (
          await asA((tx) =>
            tx.insert(affiliateActionDaily).values(actionRow(A, { date: "2026-03-02", ...over })),
          )
        )?.code,
        JSON.stringify(over),
      ).toBe("23514");
    }
    expect(
      (
        await asA((tx) =>
          tx.insert(affiliateClickDaily).values(clickRow(A, { date: "2026-03-02", clicks: -1 })),
        )
      )?.code,
    ).toBe("23514");
    expect(
      (
        await asA((tx) =>
          tx.insert(affiliatePartners).values(partnerRow(A, { partnerId: "", name: "x" })),
        )
      )?.code,
    ).toBe("23514");
  });

  it("restates facts by delete and insert: the app can't update them", async () => {
    for (const t of ["affiliate_action_daily", "affiliate_click_daily"]) {
      expect(
        (await asA((tx) => tx.execute(sql.raw(`update wh.${t} set run_id = run_id`))))?.code,
        t,
      ).toBe("42501");
    }
  });

  it("upserts a renamed partner", async () => {
    await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .insert(affiliatePartners)
        .values(partnerRow(A, { name: "Example Deals" }))
        .onConflictDoUpdate({
          target: [
            affiliatePartners.workspaceId,
            affiliatePartners.connectionId,
            affiliatePartners.partnerId,
          ],
          set: { name: "Example Deals" },
        }),
    );
    const rows = await conn.tenant.withWorkspace(A, (tx) =>
      tx.select({ name: affiliatePartners.name }).from(affiliatePartners),
    );
    expect(rows).toEqual([{ name: "Example Deals" }]);
  });

  it("removes a connection's rows with it", async () => {
    await conn.tenant.withWorkspace(B, (tx) =>
      tx.delete(connections).where(eq(connections.id, conns[B] ?? "")),
    );
    for (const table of [affiliateActionDaily, affiliateClickDaily, affiliatePartners]) {
      expect(await conn.tenant.withWorkspace(B, (tx) => tx.select().from(table))).toEqual([]);
    }
    expect(
      await conn.tenant.withWorkspace(A, (tx) => tx.select().from(affiliateActionDaily)),
    ).toHaveLength(4);
  });
});
