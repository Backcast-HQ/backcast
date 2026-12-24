// The Impact.com mapping (ADR 0056): a day's counted actions land by partner, state and currency,
// with the partner's name in wh.affiliate_partners (kept when a run gives none); a restated window
// moves an approved action out of pending on its own day, and a renamed partner shows its new name.
// Every name and number is made up.
import { randomUUID } from "node:crypto";
import {
  affiliateActionDaily,
  affiliatePartners,
  brands,
  connect,
  connections,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { asc } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkWhMappings, mappings, rawDestination } from "../src/index.ts";

const ctx = { workspaceId: "ws", connectionId: "conn", runId: "run", sourceTz: "America/Denver" };

const actionDay = (over: Record<string, unknown> = {}) => ({
  date: "2026-01-10",
  partnerId: "100001",
  partnerName: "Example Coupons",
  state: "pending",
  currency: "USD",
  actions: 3,
  saleAmount: "240.5",
  commission: "24.05",
  ...over,
});

describe("Impact.com mapping", () => {
  it("is still one stream per provider, table and period", () => {
    expect(() => checkWhMappings(mappings.allMappings)).not.toThrow();
  });

  it("lands a day's actions as counted, and the partner's name in the dimension", () => {
    const parsed = mappings.affiliateActionDay.parse(actionDay());
    expect(mappings.impactActions.map(parsed, ctx)).toEqual([
      {
        workspaceId: "ws",
        connectionId: "conn",
        date: "2026-01-10",
        partnerId: "100001",
        state: "pending",
        currency: "USD",
        sourceTz: "America/Denver",
        actions: 3,
        saleAmount: "240.5",
        commission: "24.05",
        runId: "run",
      },
    ]);
    expect(mappings.impactActions.dimension?.map(parsed, ctx)).toEqual([
      {
        workspaceId: "ws",
        connectionId: "conn",
        partnerId: "100001",
        name: "Example Coupons",
        runId: "run",
      },
    ]);
    const unnamed = mappings.affiliateActionDay.parse(actionDay({ partnerName: "" }));
    expect(mappings.impactActions.dimension?.map(unnamed, ctx)).toEqual([]);
  });

  it("refuses rows that drifted from the stream's shape", () => {
    for (const bad of [
      actionDay({ actions: 0 }),
      actionDay({ state: "declined" }),
      actionDay({ partnerId: "" }),
      actionDay({ currency: "usd" }),
      actionDay({ saleAmount: 240.5 }),
      actionDay({ commission: "1e3" }),
    ]) {
      expect(mappings.affiliateActionDay.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe.runIf(adminUrl)("Impact.com mapping, loaded", () => {
  const ws = randomUUID();
  const conn = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const KEY = ["partnerId", "state", "currency"];
  const landAndLoad = async (rows: object[], w: { from: string; to: string }) => {
    const stream = "affiliate_action_daily";
    await rawDestination({
      db: c,
      workspaceId: ws,
      runId: randomUUID(),
      streams: [{ name: stream, key: KEY }],
    }).replaceWindow(conn, stream, w, rows as never);
    const load = mappings.windowLoaderFor("impact", stream);
    if (!load) throw new Error(stream);
    return load({
      db: c,
      workspaceId: ws,
      connectionId: conn,
      stream,
      window: w,
      runId: randomUUID(),
      sourceTz: "America/Denver",
    });
  };
  const select = <T extends Parameters<Connection["tenant"]["withWorkspace"]>[1]>(fn: T) =>
    c.tenant.withWorkspace(ws, fn);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_affiliate_mappings");
    c = connect(db.appUrl, { max: 2 });
    const brand = randomUUID();
    await c.tenant.withWorkspace(ws, async (tx) => {
      await tx.insert(workspaces).values({ id: ws, name: "alpha", slug: "alpha" });
      await tx.insert(brands).values({
        workspaceId: ws,
        id: brand,
        name: "alpha",
        reportingTimeZone: "America/Denver",
        reportingCurrency: "USD",
      });
      await tx.insert(connections).values({
        workspaceId: ws,
        id: conn,
        brandId: brand,
        provider: "impact",
        externalAccountId: "IR0000000001",
        name: "Example Store",
      });
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("loads actions and partners, and a restated window moves them between states on their day", async () => {
    expect(
      await landAndLoad(
        [
          actionDay({ date: "2026-01-09" }),
          actionDay(),
          actionDay({ partnerId: "100002", partnerName: "Example Creator", actions: 1 }),
        ],
        { from: "2026-01-01", to: "2026-01-31" },
      ),
    ).toBe(3);
    // Since then the brand approved two of the 10th's three, reversed one, and the partner renamed.
    await landAndLoad(
      [
        actionDay({
          state: "approved",
          actions: 2,
          saleAmount: "200",
          commission: "20",
          partnerName: "Example Deals",
        }),
        actionDay({
          state: "reversed",
          actions: 1,
          saleAmount: "40.5",
          commission: "4.05",
          partnerName: "Example Deals",
        }),
      ],
      { from: "2026-01-10", to: "2026-01-31" },
    );
    const rows = await select((tx) =>
      tx
        .select({
          date: affiliateActionDaily.date,
          partner: affiliateActionDaily.partnerId,
          state: affiliateActionDaily.state,
          actions: affiliateActionDaily.actions,
          sales: affiliateActionDaily.saleAmount,
        })
        .from(affiliateActionDaily)
        .orderBy(asc(affiliateActionDaily.date), asc(affiliateActionDaily.state)),
    );
    expect(rows).toEqual([
      { date: "2026-01-09", partner: "100001", state: "pending", actions: 3, sales: "240.500000" },
      { date: "2026-01-10", partner: "100001", state: "approved", actions: 2, sales: "200.000000" },
      { date: "2026-01-10", partner: "100001", state: "reversed", actions: 1, sales: "40.500000" },
    ]);
    const partners = await select((tx) =>
      tx
        .select({ id: affiliatePartners.partnerId, name: affiliatePartners.name })
        .from(affiliatePartners)
        .orderBy(asc(affiliatePartners.partnerId)),
    );
    expect(partners).toEqual([
      { id: "100001", name: "Example Deals" },
      { id: "100002", name: "Example Creator" },
    ]);
  });
});
