// The Overview's headline for many brands (ADR 0062), on the demo data: every tile is the brand
// page's own number for the same days, from the one source its tile names, whatever kind of business
// the brand is and even while a source is behind. And in one currency, with targets, problems said,
// and nothing of a brand or a workspace the user can't see.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  listBrands,
  memberships,
  setMemberAccess,
  users,
  withMember,
  workspaces,
  type BusinessType,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { DEMO_WORKSPACE, loadDemo } from "@backcast/demo";
import { createEngagement, createTarget } from "@backcast/goals";
import type { PortfolioBrand, PortfolioFailure, QueryServices } from "@backcast/plugin-api";
import {
  brandServices,
  metricInfo,
  PortfolioError,
  portfolioRows,
  type PortfolioQuery,
} from "@backcast/semantic";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadDashboard } from "../lib/dashboard.ts";

const WS: string = DEMO_WORKSPACE.id;
const user = randomUUID();
const outsider = randomUUID();
const quiet = randomUUID(); // a brand with no sources, in CAD
const B = randomUUID();
const now = new Date("2026-12-05T17:00:00Z");
const days = { from: "2026-11-01", to: "2026-11-30" };

describe.runIf(adminUrl)("portfolioRows", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  let c: Connection;
  let demo: string;
  let query: QueryServices;
  const as = <T>(fn: (tx: ScopedTx) => Promise<T>, ws = WS, who = user) =>
    withMember(c.tenant, who, ws, fn);
  const rows = (q: Partial<PortfolioQuery> = {}) =>
    as((tx) => portfolioRows(tx, { userId: user, ...days, now, ...q }));
  const demoRow = async (q: Partial<PortfolioQuery> = {}): Promise<PortfolioBrand> => {
    const [row] = await rows({ brandIds: [demo], ...q });
    if (!row) throw new Error("the demo brand has no row");
    return row;
  };
  const ofType = (businessType: BusinessType) =>
    admin.query("update brands set business_type = $1 where id = $2", [businessType, demo]);

  /** The key numbers the brand page shows, by label: each value and what it's compared with. */
  const page = () =>
    as(async (tx) => {
      const shown = await loadDashboard(tx, {
        brandId: demo,
        userId: user,
        make: false,
        now,
        tabId: undefined,
        picks: undefined,
        reader: "shared",
      });
      if (!shown?.ok) throw new Error("the Dashboard didn't load");
      expect(shown.run.resolved.range.days).toEqual(days);
      const out = new Map<string, { value: string | null; previous: string | null }>();
      for (const m of shown.run.modules) {
        if (m.kind !== "ready" || m.module.type !== "kpis") continue;
        const main = m.answers.main;
        if (!main?.ok) throw new Error("a module wasn't answered");
        for (const key of m.module.metrics) {
          out.set(metricInfo(key).label, {
            value: main.response.rows[0]?.values[key] ?? null,
            previous: main.response.compare_rows?.[0]?.values[key] ?? null,
          });
        }
      }
      return out;
    });

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_portfolio");
    c = connect(db.appUrl, { max: 4 });
    await loadDemo(c, { from: "2026-10-01", to: "2026-11-30" });
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    // Euros to dollars and Canadian dollars every day but the 30th of October.
    await admin.query(`insert into wh.fx_rates
      select d::date, 'EUR', q.code, q.rate, 'test'
        from generate_series('2026-10-01'::date, '2026-12-04', '1 day') d,
             (values ('USD', 1.25), ('CAD', 1.5)) q(code, rate)
       where d <> '2026-10-30'
      on conflict do nothing`);
    for (const id of [user, outsider]) {
      await c.tenant.withUser(id, (tx) =>
        tx.insert(users).values({ id, email: `${id}@example.com` }),
      );
    }
    await c.tenant.withWorkspace(WS, async (tx) => {
      await tx.insert(memberships).values({ workspaceId: WS, userId: user, role: "member" });
      const [own] = await listBrands(tx);
      if (!own) throw new Error("no demo brand");
      demo = own.id;
      await tx.insert(brands).values({
        workspaceId: WS,
        id: quiet,
        name: "A quiet brand",
        reportingTimeZone: "UTC",
        reportingCurrency: "CAD",
      });
      const engagementId = await createEngagement(tx, {
        workspaceId: WS,
        brandId: demo,
        name: "Q4",
        startsOn: "2026-10-01",
        endsOn: "2026-12-31",
      });
      for (const [metricKey, period, value, visibility] of [
        ["revenue@shopify", "quarter", "1000000", "shared"],
        ["aov@shopify", "month", "50", "shared"],
        ["spend@meta-ads", "month", "9000", "internal"],
        ["average_engagement_time@ga4", "month", "60", "internal"],
      ] as const) {
        await createTarget(tx, {
          workspaceId: WS,
          brandId: demo,
          engagementId,
          metricKey,
          rule: "reach",
          period,
          value,
          validFrom: "2026-10-01",
          visibility,
          createdBy: user,
        });
      }
    });
    await c.tenant.withWorkspace(B, async (tx) => {
      await tx.insert(workspaces).values({ id: B, name: "other", slug: "portfolio-other" });
      await tx.insert(memberships).values({ workspaceId: B, userId: outsider, role: "owner" });
      await tx.insert(brands).values({
        workspaceId: B,
        id: randomUUID(),
        name: "another workspace's",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      });
    });
    query = brandServices({ tenant: c.tenant, now: () => now, onError: () => {} }).query;
  }, 240_000);

  afterAll(async () => {
    await admin?.end();
    await c?.close();
    await db?.drop();
  });

  const expectThePage = async () => {
    const shown = await page();
    const { tiles } = await demoRow({ compare: "previous_period" });
    expect(tiles.length).toBeGreaterThan(0);
    for (const tile of tiles) {
      expect({ value: tile.value, previous: tile.previous }, tile.label).toEqual(
        shown.get(tile.label),
      );
    }
    return tiles;
  };

  it.each(["online_store", "lead_generation", "both"] as const)(
    "has the brand page's own numbers for %s",
    async (type) => {
      await ofType(type);
      try {
        const tiles = await expectThePage();
        // Spend is a tile per ad platform, each naming it: never one picked, never a sum.
        const spend = tiles.filter((t) => t.metric === "spend");
        expect(spend.length).toBeGreaterThan(1);
        expect(spend.map((t) => t.source)).toEqual(
          expect.arrayContaining([
            { key: "google-ads", name: "Google Ads" },
            { key: "meta-ads", name: "Meta Ads" },
          ]),
        );
        const keys = tiles.map((t) => `${t.metric} ${t.source.key}`);
        expect(new Set(keys).size).toBe(keys.length);
        expect(tiles.every((t) => t.label.endsWith(` · ${t.source.name}`))).toBe(true);
        expect(spend.every((t) => t.value !== null && t.previous !== null)).toBe(true);
        expect(tiles.some((t) => t.metric === "revenue")).toBe(type !== "lead_generation");
        expect(tiles.some((t) => t.metric === "leads")).toBe(type !== "online_store");
      } finally {
        await ofType("online_store");
      }
    },
  );

  it("stops where the brand page stops while a source is behind", async () => {
    const before = await demoRow();
    const sessions = `connection_id in (select id from connections where brand_id = '${demo}' and provider = 'ga4')
      and stream = 'sessions_by_channel_daily'`;
    const { rows: was } = await admin.query<{ day: string }>(
      `select complete_through::text as day from sync_state where ${sessions}`,
    );
    const through = (day: string | undefined) =>
      admin.query(`update sync_state set complete_through = $1 where ${sessions}`, [day]);
    expect(was).toHaveLength(1);
    await through("2026-11-10");
    try {
      const tiles = await expectThePage();
      // Sessions, which has no tile here, holds back the module it's read in, as on the page.
      const revenue = (list: typeof tiles) => list.find((t) => t.metric === "revenue")?.value;
      expect(revenue(tiles)).not.toBe(revenue(before.tiles));
    } finally {
      await through(was[0]?.day);
    }
  });

  it("is a row per brand they can see, by name, with no data as null", async () => {
    const all = await rows();
    expect(all.map((b) => b.brandId)).toEqual([quiet, demo]);
    expect(all[0]).toMatchObject({
      name: "A quiet brand",
      businessType: "online_store",
      currency: "CAD",
      targets: [],
    });
    expect(all[0]?.tiles.length).toBeGreaterThan(0);
    expect(all[0]?.tiles.every((t) => t.value === null && t.previous === null)).toBe(true);
    const aov = all[1]?.tiles.find((t) => t.metric === "aov");
    expect(aov).toMatchObject({ unit: "currency", direction: "up", additive: false });
    expect(Number(aov?.parts?.numerator) / Number(aov?.parts?.denominator)).toBeCloseTo(
      Number(aov?.value),
      6,
    );
    expect(aov?.parts).not.toHaveProperty("previousNumerator");
    const spend = all[1]?.tiles.find((t) => t.metric === "spend");
    // Neither way is good news in itself, as the catalog says.
    expect(spend).toMatchObject({ direction: "neutral", additive: true });
    expect(all.map((b) => b.problems)).toEqual([[], []]);
    expect(spend).not.toHaveProperty("parts");
  });

  it("answers the same through core.query.portfolio", async () => {
    const q = { userId: user, ...days, compare: "previous_year", currency: "CAD" } as const;
    expect(await query.portfolio({ workspaceId: WS, ...q })).toEqual(await rows(q));
  });

  it("converts to one currency, and a target with its pace unmoved", async () => {
    const own = await demoRow();
    const cad = await demoRow({ currency: "CAD" });
    expect(cad.currency).toBe("CAD");
    const value = (row: PortfolioBrand, metric: string) =>
      Number(row.tiles.find((t) => t.metric === metric)?.value);
    expect(value(cad, "revenue") / value(own, "revenue")).toBeCloseTo(1.2, 8);
    expect(value(cad, "orders")).toBe(value(own, "orders"));
    const [target, asked] = [own, cad].map((r) =>
      r.targets.find((t) => t.metric === "revenue@shopify"),
    );
    expect(target).toMatchObject({
      label: "Revenue · Shopify, Q4",
      sources: [{ key: "shopify", name: "Shopify" }],
      unit: "currency",
      target: "1000000",
      endsOn: "2026-12-31",
    });
    expect(target?.pace).toBeGreaterThan(0);
    expect(asked).toMatchObject({ target: "1200000", pace: target?.pace });
    expect(Number(asked?.actual) / Number(target?.actual)).toBeCloseTo(1.2, 8);
    // A rate has no pace.
    expect(own.targets.find((t) => t.metric === "aov@shopify")).toMatchObject({ pace: null });
  });

  it("gives internal targets only when asked", async () => {
    const internal = (row: PortfolioBrand) =>
      row.targets.some((t) => t.metric === "spend@meta-ads");
    expect(internal(await demoRow())).toBe(false);
    const row = await demoRow({ reader: "internal" });
    expect(internal(row)).toBe(true);
    // A duration is in seconds, never a count.
    expect(row.targets.find((t) => t.metric === "average_engagement_time@ga4")?.unit).toBe(
      "seconds",
    );
  });

  it("names in the row what is missing for want of a rate, never as no data", async () => {
    const day = { from: "2026-10-30", to: "2026-10-30" };
    const row = await demoRow({ currency: "CAD", ...day, reader: "internal" });
    expect(row.tiles.find((t) => t.metric === "revenue")?.value).toBeNull();
    expect(row.tiles.find((t) => t.metric === "orders")?.value).not.toBeNull();
    // A target on an amount is left out; one in seconds needs no rate.
    expect(row.targets.map((t) => t.unit)).toEqual(["seconds"]);
    const [problem, ...more] = row.problems;
    expect(more).toEqual([]);
    expect(problem).toMatchObject({
      code: "missing_fx_rate",
      rates: [{ currency: "USD", date: "2026-10-30" }],
    });
    // Every null amount, and only those: orders and leads have their numbers.
    const amounts = row.tiles.filter((t) => t.unit === "currency");
    expect(amounts.length).toBeGreaterThan(2);
    expect(problem?.tiles).toEqual(
      amounts.map((t) => ({ metric: t.metric, source: t.source.key, field: "value" })),
    );
    expect(problem?.targets.map((t) => [t.label, t.leftOut])).toEqual(
      expect.arrayContaining([
        ["Revenue · Shopify, Q4", true],
        ["Spend · Meta Ads, Q4", true],
      ]),
    );
    // The same day before, when only the comparison had none.
    const after = await demoRow({
      currency: "CAD",
      from: "2026-10-31",
      to: "2026-10-31",
      compare: "previous_period",
    });
    expect(after.problems[0]?.tiles.every((t) => t.field === "previous")).toBe(true);
    expect(after.tiles.find((t) => t.metric === "revenue")?.value).not.toBeNull();
    // In its own currency nothing is missing; nor for a brand with no data at all.
    expect((await demoRow(day)).problems).toEqual([]);
    const [none] = await rows({ brandIds: [quiet], currency: "USD", ...day });
    expect(none?.tiles.every((t) => t.value === null)).toBe(true);
    expect(none?.problems).toEqual([]);
    // Through a plugin, the same.
    const [plugged] = await query.portfolio({
      workspaceId: WS,
      userId: user,
      brandIds: [demo],
      currency: "CAD",
      reader: "internal",
      ...day,
    });
    expect(plugged).toEqual(row);
  });

  it("names a target whose value so far had no rate into the brand's own currency", async () => {
    // One day of Meta's spend in Canadian dollars, on the day with no rate.
    const move = (from: string, to: string) =>
      admin.query(
        `update wh.ad_campaign_daily set currency = $2 where currency = $1 and date = '2026-10-30'
           and connection_id in (select id from connections where brand_id = $3 and provider = 'meta-ads')`,
        [from, to, demo],
      );
    await move("USD", "CAD");
    try {
      const row = await demoRow({ from: "2026-10-01", to: "2026-10-31", reader: "internal" });
      const target = row.targets.find((t) => t.metric === "spend@meta-ads");
      expect(target).toMatchObject({ actual: null, pace: null });
      expect(row.problems).toEqual([
        {
          code: "missing_fx_rate",
          rates: [{ currency: "CAD", date: "2026-10-30" }],
          tiles: [{ metric: "spend", source: "meta-ads", field: "value" }],
          targets: [{ targetId: target?.targetId, label: target?.label, leftOut: false }],
        },
      ]);
    } finally {
      await move("CAD", "USD");
    }
  });

  it("leaves out a brand that can't be read only when someone is told", async () => {
    await admin.query(
      `create function explode(uuid) returns boolean language plpgsql as
         $$ begin if $1 = '${demo}' then raise exception 'secret detail'; end if; return true; end $$;
       create policy exploding on connections as restrictive for select to backcast_app using (explode(brand_id))`,
    );
    const ask = { userId: user, ...days };
    try {
      await expect(rows()).rejects.toThrow(PortfolioError);
      await expect(query.portfolio({ workspaceId: WS, ...ask })).rejects.toThrow(
        "1 brand couldn't be read",
      );
      for (const run of [
        rows,
        (q: Partial<PortfolioQuery>) => query.portfolio({ workspaceId: WS, ...ask, ...q }),
      ]) {
        const failed: PortfolioFailure[] = [];
        const left = await run({ onFailed: (f) => failed.push(f) });
        expect(left.map((b) => b.brandId)).toEqual([quiet]);
        expect(failed).toEqual([{ brandId: demo, reason: "failed" }]);
      }
    } finally {
      await admin.query("drop policy exploding on connections; drop function explode(uuid)");
    }
  });

  it("shows nobody a brand or a workspace they can't see", async () => {
    expect(await rows({ userId: "nobody" })).toEqual([]);
    expect(await query.portfolio({ workspaceId: WS, userId: outsider, ...days })).toEqual([]);
    expect(await rows({ brandIds: [randomUUID()] })).toEqual([]);
    const theirs = await as(
      (tx) => portfolioRows(tx, { userId: outsider, ...days, now }),
      B,
      outsider,
    );
    expect(theirs.map((b) => b.name)).toEqual(["another workspace's"]);
    // A transaction that isn't that user's own holds nobody to their brands: never answered.
    const refused = /opened with withMember for that user/;
    await expect(
      c.tenant.withWorkspace(WS, (tx) => portfolioRows(tx, { userId: user, ...days, now })),
    ).rejects.toThrow(refused);
    await expect(rows({ userId: outsider })).rejects.toThrow(refused);
    // Someone held to some brands (ADR 0060) gets those, by either way in, asked for or not.
    const hold = (brandIds: string[] | null) =>
      c.tenant.withWorkspace(WS, (tx) => setMemberAccess(tx, user, { role: "member", brandIds }));
    await hold([quiet]);
    try {
      for (const brandIds of [undefined, [demo, quiet]]) {
        const q = brandIds ? { brandIds } : {};
        expect((await rows(q)).map((b) => b.brandId)).toEqual([quiet]);
        const through = await query.portfolio({ workspaceId: WS, userId: user, ...days, ...q });
        expect(through.map((b) => b.brandId)).toEqual([quiet]);
      }
      // A client gets the shared targets of their brands alone, whatever the host asks for.
      await c.tenant.withWorkspace(WS, (tx) =>
        setMemberAccess(tx, user, { role: "client", brandIds: [demo] }),
      );
      const asked = { userId: user, ...days, reader: "internal" as const };
      const inTx = await withMember(
        c.tenant,
        user,
        WS,
        (tx) => portfolioRows(tx, { ...asked, now }),
        { clients: "read" },
      );
      const shared = await query.portfolio({ workspaceId: WS, ...asked });
      for (const [row, ...rest] of [inTx, shared]) {
        expect(rest).toEqual([]);
        expect(row?.brandId).toBe(demo);
        expect(row?.tiles.length).toBeGreaterThan(0);
        expect(row?.targets.map((t) => t.metric).sort()).toEqual([
          "aov@shopify",
          "revenue@shopify",
        ]);
      }
      await hold([]);
      expect(await rows()).toEqual([]);
      expect(await query.portfolio({ workspaceId: WS, userId: user, ...days })).toEqual([]);
    } finally {
      await hold(null);
    }
    await admin.query(
      `create policy narrowed on brands as restrictive for select to backcast_app using (id <> '${demo}')`,
    );
    try {
      expect((await rows()).map((b) => b.brandId)).toEqual([quiet]);
      const through = await query.portfolio({ workspaceId: WS, userId: user, ...days });
      expect(through.map((b) => b.brandId)).toEqual([quiet]);
    } finally {
      await admin.query("drop policy narrowed on brands");
    }
  });

  it("refuses bad days and too many brands", async () => {
    await expect(rows({ from: "2026-12-01" })).rejects.toThrow(/from is after to/);
    await expect(
      rows({ brandIds: Array.from({ length: 201 }, () => randomUUID()) }),
    ).rejects.toThrow(/at most 200 brands/);
  });
});
