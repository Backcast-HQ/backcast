// wh.custom_daily (migration 0032, ADR 0015): tenant isolation, exact values and the checks.
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  connections,
  customDaily,
  postgresError,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const connA = randomUUID();
const connB = randomUUID();

const fact = (
  workspaceId: string,
  connectionId: string,
  over: Partial<typeof customDaily.$inferInsert> = {},
): typeof customDaily.$inferInsert => ({
  workspaceId,
  connectionId,
  date: "2026-01-05",
  dimsKey: "Radio",
  metric: "spend",
  label: "Spend (€)",
  dimensions: { Channel: "Radio" },
  sourceTz: "Europe/Berlin",
  value: "1234567890.123456789",
  runId: randomUUID(),
  ...over,
});

async function failure(promise: Promise<unknown>) {
  return postgresError(
    await promise.then(
      () => undefined,
      (e: unknown) => e,
    ),
  );
}

describe.runIf(adminUrl)("wh custom data", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let raw: pg.Client;
  const asA = (fn: Parameters<typeof conn.tenant.withWorkspace<unknown>>[1]) =>
    failure(conn.tenant.withWorkspace(A, fn));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_custom");
    conn = connect(db.appUrl, { max: 4 });
    raw = new pg.Client({ connectionString: db.appUrl });
    await raw.connect();
    for (const [ws, slug, c] of [
      [A, "alpha", connA],
      [B, "bravo", connB],
    ] as const) {
      const brand = randomUUID();
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: slug,
          reportingTimeZone: "Europe/Berlin",
          reportingCurrency: "EUR",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: c,
          brandId: brand,
          provider: "sheets",
          externalAccountId: `${slug}!Spend`,
          name: slug,
        });
      });
      await conn.tenant.withWorkspace(ws, (tx) =>
        tx.execute(
          sql`select ensure_month_partitions('wh.custom_daily'::regclass, '2026-01-01', '2026-01-31')`,
        ),
      );
      await conn.tenant.withWorkspace(ws, (tx) => tx.insert(customDaily).values(fact(ws, c)));
    }
  });

  afterAll(async () => {
    await raw?.end();
    await conn?.close();
    await db?.drop();
  });

  it("shows a workspace only its own rows, and nothing with no workspace set", async () => {
    const rows = await conn.tenant.withWorkspace(A, (tx) => tx.select().from(customDaily));
    expect(rows.map((r) => r.workspaceId)).toEqual([A]);
    expect((await raw.query("select * from wh.custom_daily")).rows).toEqual([]);
  });

  it("refuses writes into another workspace and leaves its rows alone", async () => {
    expect(
      (await asA((tx) => tx.insert(customDaily).values(fact(B, connB, { date: "2026-01-06" }))))
        ?.code,
    ).toBe("42501");
    expect(
      (await asA((tx) => tx.insert(customDaily).values(fact(A, connB, { date: "2026-01-06" }))))
        ?.code,
    ).toBe("23503");
    const deleted = await conn.tenant.withWorkspace(A, (tx) =>
      tx.delete(customDaily).where(eq(customDaily.connectionId, connB)).returning(),
    );
    expect(deleted).toEqual([]);
    expect(await conn.tenant.withWorkspace(B, (tx) => tx.select().from(customDaily))).toHaveLength(
      1,
    );
  });

  it("keeps every digit of a value", async () => {
    const [row] = await conn.tenant.withWorkspace(A, (tx) =>
      tx.select({ value: customDaily.value }).from(customDaily),
    );
    expect(row?.value).toBe("1234567890.123456789");
  });

  it("rejects an empty metric, a bad zone and dimensions that aren't an object", async () => {
    for (const over of [
      { metric: "" },
      { metric: "x".repeat(65) },
      { sourceTz: "CET+1" },
      { dimensions: ["Radio"] as unknown as Record<string, string> },
    ]) {
      expect(
        (
          await asA((tx) =>
            tx.insert(customDaily).values(fact(A, connA, { date: "2026-01-07", ...over })),
          )
        )?.code,
        JSON.stringify(over),
      ).toBe("23514");
    }
  });

  it("goes with its connection", async () => {
    await conn.tenant.withWorkspace(B, (tx) =>
      tx.delete(connections).where(eq(connections.id, connB)),
    );
    expect(await conn.tenant.withWorkspace(B, (tx) => tx.select().from(customDaily))).toEqual([]);
  });
});
