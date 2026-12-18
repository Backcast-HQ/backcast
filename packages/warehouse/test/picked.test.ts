// The picked destination (ADR 0044): one pick's rows replaced in raw and wh together, other picks
// untouched, a workspace never writing or counting another's rows.
import { randomUUID } from "node:crypto";
import {
  ContractViolationError,
  PermanentError,
  type LandedPickedRow,
} from "@backcast/connectors-sdk";
import {
  brands,
  connect,
  connections,
  pickedDaily,
  rawRecords,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pickedDestination } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const connA = randomUUID();
const connB = randomUUID();
const window = { from: "2026-12-01", to: "2026-12-03" };

const row = (pick: string, date: string, over: Partial<LandedPickedRow> = {}): LandedPickedRow => ({
  pick,
  date,
  period: "day",
  dims: { form: "contact" },
  dimsKey: "0123456789abcdef0123456789abcdef",
  folded: false,
  metric: "eventCount",
  amount: "4",
  currency: null,
  ...over,
});

describe.runIf(adminUrl)("picked destination", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  const dest = (workspaceId: string) =>
    pickedDestination({
      db: conn,
      workspaceId,
      runId: randomUUID(),
      sourceTz: "America/Denver",
      keepFrom: null,
    });
  const rowsOf = (workspaceId: string) =>
    conn.tenant.withWorkspace(workspaceId, (tx) => tx.select().from(pickedDaily));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_picked");
    conn = connect(db.appUrl, { max: 4 });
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
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: c,
          brandId: brand,
          provider: "ga4",
          externalAccountId: slug,
          name: slug,
        });
      });
    }
  });

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("replaces one pick's rows in raw and wh, leaving another pick's", async () => {
    await dest(A).replacePicked(
      connA,
      window,
      ["form", "page"],
      [row("form", "2026-12-01"), row("form", "2026-12-02"), row("page", "2026-12-02")],
    );
    await dest(A).replacePicked(
      connA,
      window,
      ["form"],
      [row("form", "2026-12-03", { amount: "9" })],
    );
    const rows = await rowsOf(A);
    expect(rows.map((r) => [r.pickKey, r.date]).sort()).toEqual([
      ["form", "2026-12-03"],
      ["page", "2026-12-02"],
    ]);
    expect(rows.find((r) => r.pickKey === "form")).toMatchObject({
      amount: "9",
      sourceTz: "America/Denver",
    });
    const raw = await conn.tenant.withWorkspace(A, (tx) =>
      tx.select().from(rawRecords).where(eq(rawRecords.stream, "picked_fields")),
    );
    expect(raw.map((r) => [r.groupKey, r.date]).sort()).toEqual([
      ["form", "2026-12-03"],
      ["page", "2026-12-02"],
    ]);
    expect(await dest(A).countPicked(connA, window, ["form"])).toBe(1);
    expect(await dest(A).countPicked(connA, window, ["form", "page"])).toBe(2);
  });

  it("lands a distinct metric's month dated before the window's first day", async () => {
    await dest(A).replacePicked(
      connA,
      { from: "2026-11-30", to: "2026-12-03" },
      ["users"],
      [row("users", "2026-11-01", { period: "month", metric: "activeUsers" })],
    );
    expect((await rowsOf(A)).some((r) => r.pickKey === "users" && r.period === "month")).toBe(true);
  });

  it("refuses rows of a pick not being replaced, and rows the warehouse refuses", async () => {
    await expect(
      dest(A).replacePicked(connA, window, ["form"], [row("page", "2026-12-01")]),
    ).rejects.toThrow(ContractViolationError);
    await expect(
      dest(A).replacePicked(
        connA,
        window,
        ["form"],
        [row("form", "2026-12-01", { currency: "usd" })],
      ),
    ).rejects.toThrow(ContractViolationError);
  });

  it("never writes, deletes or counts another workspace's rows", async () => {
    await dest(B).replacePicked(connB, window, ["form"], [row("form", "2026-12-01")]);
    await expect(
      dest(A).replacePicked(connB, window, ["form"], [row("form", "2026-12-02")]),
    ).rejects.toThrow(PermanentError);
    expect(await dest(A).countPicked(connB, window, ["form"])).toBe(0);
    await dest(A).replacePicked(connB, window, ["form"], []);
    expect(await rowsOf(B)).toHaveLength(1);
  });
});
