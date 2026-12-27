// `core.query` and `core.goals` (ADR 0062) through a small plugin, against a real database: three
// brands in one call and one currency, a ratio's parts, what may be totaled, each brand's own days,
// targets paced as the brand page paces them, and nothing at all about a brand the user can't see.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  brands,
  connect,
  connections,
  createCustomMetric,
  memberships,
  setMemberAccess,
  users,
  webSessionsDaily,
  workspaces,
  type Connection,
  type MembershipRole,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { createEngagement, createTarget } from "@backcast/goals";
import {
  definePlugin,
  startPlugins,
  type BrandAnswer,
  type BrandFailure,
  type BrandsQuery,
  type CoreServices,
} from "@backcast/plugin-api";
import { brandServices, checkCustomMetric, loadRunningTargets, runQuery } from "@backcast/semantic";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const A = randomUUID();
const B = randomUUID();
const user = randomUUID();
const outsider = randomUUID();
const run = randomUUID();
const now = new Date("2026-12-11T03:00:00Z");

const brand = { usd: randomUUID(), cad: randomUUID(), eur: randomUUID(), archived: randomUUID() };
const other = randomUUID(); // in workspace B
const range = { from: "2026-12-01", to: "2026-12-31" };

type Asked = Partial<BrandsQuery>;

describe.runIf(adminUrl)("core.query and core.goals", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  let c: Connection;
  let core: CoreServices;
  const errors: unknown[] = [];

  /** The services as a plugin gets them, at its start. */
  const plugged = async (limits?: Parameters<typeof brandServices>[0]["limits"]) => {
    let given: CoreServices | undefined;
    const plugin = definePlugin({ name: "@example/side-by-side", start: (s) => void (given = s) });
    startPlugins(
      [plugin],
      () => ({
        reports: {} as CoreServices["reports"],
        ...brandServices({
          tenant: c.tenant,
          now: () => now,
          onError: (e) => errors.push(e),
          ...(limits ? { limits } : {}),
        }),
      }),
      (_, error) => errors.push(error),
    );
    await new Promise((r) => setTimeout(r, 0));
    if (!given) throw new Error("the plugin didn't start");
    return given;
  };
  const ask = (q: Asked = {}, services = core) => {
    const { query } = services;
    if (!query) throw new Error("no query service");
    return query.run({
      workspaceId: A,
      userId: user,
      brandIds: [brand.usd, brand.cad, brand.eur],
      metrics: ["spend@google-ads", "ctr@google-ads"],
      range,
      ...q,
    });
  };
  const goals = (
    q: Partial<Parameters<NonNullable<CoreServices["goals"]>["progress"]>[0]> = {},
  ) => {
    if (!core.goals) throw new Error("no goals service");
    return core.goals.progress({
      workspaceId: A,
      userId: user,
      brandIds: [brand.usd, brand.cad],
      range,
      ...q,
    });
  };
  const ok = (answers: (BrandAnswer | BrandFailure)[]) =>
    answers.map((a) => {
      if (!a.ok) throw new Error(`${a.reason}: ${a.message}`);
      return a;
    });

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_brand_services");
    c = connect(db.appUrl, { max: 4 });
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    for (const table of ["ad_campaign_daily", "web_sessions_daily"]) {
      await admin.query(
        "select ensure_month_partitions($1::regclass, '2026-11-01', '2026-12-31')",
        [`wh.${table}`],
      );
    }
    // One rate a day, in euros as the ECB publishes them; none on the 9th.
    await admin.query(`insert into wh.fx_rates
      select d::date, 'EUR', q.code, q.rate, 'ecb'
        from generate_series('2026-11-01'::date, '2026-12-31', '1 day') d,
             (values ('USD', 1.25), ('CAD', 1.5)) q(code, rate)
       where d <> '2026-12-09'`);
    await c.tenant.withUser(user, (tx) =>
      tx.insert(users).values({ id: user, email: "owner@example.com" }),
    );
    await c.tenant.withUser(outsider, (tx) =>
      tx.insert(users).values({ id: outsider, email: "outsider@example.com" }),
    );
    for (const [ws, own] of [
      [
        A,
        [
          // At 3:00 UTC on the 11th it's still the 10th in Denver.
          [brand.usd, "usd", "USD", "America/Denver"],
          [brand.cad, "cad", "CAD", "UTC"],
          [brand.eur, "eur", "EUR", "UTC"],
          [brand.archived, "archived", "USD", "UTC"],
        ],
      ],
      [B, [[other, "other", "USD", "UTC"]]],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx
          .insert(workspaces)
          .values({ id: ws, name: ws.slice(0, 8), slug: `s${ws.slice(0, 8)}` });
        await tx
          .insert(memberships)
          .values({ workspaceId: ws, userId: ws === A ? user : outsider, role: "member" });
        for (const [id, name, currency, zone] of own) {
          await tx.insert(brands).values({
            workspaceId: ws,
            id,
            name,
            reportingTimeZone: zone,
            reportingCurrency: currency,
            ...(name === "archived" ? { archivedAt: now } : {}),
          });
          const google = randomUUID();
          const ga4 = randomUUID();
          await tx.insert(connections).values(
            [
              { id: google, provider: "google-ads" },
              { id: ga4, provider: "ga4" },
            ].map((x) => ({
              workspaceId: ws,
              brandId: id,
              externalAccountId: x.id,
              name: x.provider,
              accountTimeZone: zone,
              ...x,
            })),
          );
          await tx.insert(adCampaignDaily).values(
            ["2026-11-10", "2026-12-01", "2026-12-08", "2026-12-10"].map((date) => ({
              workspaceId: ws,
              connectionId: google,
              date,
              campaignId: "c1",
              sourceTz: zone,
              currency,
              impressions: 1000,
              clicks: 30,
              spend: "60",
              runId: run,
            })),
          );
          await tx.insert(webSessionsDaily).values({
            workspaceId: ws,
            connectionId: ga4,
            date: "2026-12-02",
            channelGroup: "Direct",
            source: "(direct)",
            medium: "(none)",
            sourceTz: zone,
            currency,
            sessions: 5,
            engagedSessions: 0,
            screenPageViews: 0,
            keyEvents: "0",
            totalRevenue: "0",
            userEngagementSeconds: 0,
            runId: run,
          });
        }
      });
    }
    // The euro brand's ads have synced through the 5th only.
    await admin.query(
      `insert into sync_state (workspace_id, connection_id, stream, complete_through)
       select workspace_id, id, 'campaign_performance_daily', '2026-12-05'
         from connections where brand_id = $1 and provider = 'google-ads'`,
      [brand.eur],
    );
    await c.tenant.withWorkspace(A, async (tx) => {
      const engagementId = await createEngagement(tx, {
        workspaceId: A,
        brandId: brand.cad,
        name: "Q4",
        startsOn: "2026-10-01",
        endsOn: "2026-12-31",
      });
      // A team's own metric across two sources, which only a team may make (ADR 0045).
      await createCustomMetric(
        tx,
        {
          workspaceId: A,
          brandId: brand.cad,
          userId: user,
          metric: {
            key: "session_cost",
            label: "Cost per session",
            unit: "currency",
            direction: "down",
            definition: {
              kind: "calculated",
              op: "divide",
              left: { kind: "metric", key: "spend@google-ads" },
              right: { kind: "metric", key: "sessions@ga4" },
            },
          },
        },
        checkCustomMetric,
      );
      for (const [metricKey, rule, value, visibility] of [
        ["metric.session_cost", "stay_below", "40", "internal"],
        ["spend@google-ads", "stay_below", "310", "shared"],
        ["ctr@google-ads", "stay_above", "2", "shared"],
        ["clicks@google-ads", "reach", "100", "internal"],
      ] as const) {
        await createTarget(tx, {
          workspaceId: A,
          brandId: brand.cad,
          engagementId,
          metricKey,
          rule,
          period: "month",
          value,
          validFrom: "2026-10-01",
          visibility,
          createdBy: user,
        });
      }
    });
    core = await plugged();
  }, 120_000);

  beforeEach(() => {
    errors.length = 0;
  });

  afterAll(async () => {
    await admin?.end();
    await c?.close();
    await db?.drop();
  });

  it("answers three brands in one call, each on its own days and in its own currency", async () => {
    const answers = ok(await ask());
    expect(answers.map((a) => [a.brandId, a.currency, a.timeZone, a.completeThrough])).toEqual([
      // The 10th hasn't finished in Denver.
      [brand.usd, "USD", "America/Denver", "2026-12-09"],
      [brand.cad, "CAD", "UTC", "2026-12-10"],
      [brand.eur, "EUR", "UTC", "2026-12-05"],
    ]);
    expect(answers.map((a) => a.metrics[0]?.value)).toEqual(["120", "180", "60"]);
    expect(answers[2]?.warnings).toContainEqual(expect.objectContaining({ code: "sync_behind" }));
    expect(answers[0]?.metrics[0]).toEqual({
      metric: "spend@google-ads",
      label: "Spend · Google Ads",
      unit: "currency",
      direction: "neutral",
      additive: true,
      value: "120",
      previous: null,
    });
  });

  it("puts them in one currency, with a ratio's parts and what may be totaled", async () => {
    const answers = ok(
      await ask({
        metrics: ["spend@google-ads", "cost_per_click@google-ads", "web_users@ga4"],
        currency: "USD",
        compare: "previous_period",
      }),
    );
    expect(answers.map((a) => a.currency)).toEqual(["USD", "USD", "USD"]);
    // 60 of each a day: CAD at 1.25/1.5, EUR at 1.25.
    expect(answers.map((a) => a.metrics[0]?.value)).toEqual(["120", "150", "75"]);
    expect(answers.map((a) => a.metrics.map((m) => m.additive))).toEqual(
      answers.map(() => [true, false, false]),
    );
    const cpc = answers[1]?.metrics[1];
    expect(cpc?.parts).toMatchObject({ numerator: "150", denominator: "90", additive: true });
    expect(cpc?.parts).toHaveProperty("previousNumerator");
  });

  it("says a rate is missing rather than guess", async () => {
    // The 9th has no rate, and only the brand whose amounts need one that day.
    await admin.query(
      "update wh.ad_campaign_daily set date = '2026-12-09' where date = '2026-12-08' and currency = 'CAD'",
    );
    try {
      const [usd, cad] = ok(await ask({ currency: "USD" }));
      expect(usd?.metrics[0]?.value).toBe("120");
      expect(cad?.metrics[0]?.value).toBeNull();
      expect(cad?.metrics[1]?.value).toBe("3");
      expect(cad?.warnings).toContainEqual({
        code: "missing_fx_rate",
        currency: "CAD",
        date: "2026-12-09",
      });
    } finally {
      await admin.query(
        "update wh.ad_campaign_daily set date = '2026-12-08' where date = '2026-12-09' and currency = 'CAD'",
      );
    }
  });

  it("answers null for a brand without the source, never zero", async () => {
    const [usd] = ok(await ask({ metrics: ["spend@meta-ads"], brandIds: [brand.usd] }));
    expect(usd?.metrics[0]?.value).toBeNull();
    expect(usd?.warnings).toContainEqual(expect.objectContaining({ code: "unbound_metric" }));
  });

  it("leaves out brands the user can't see, and says nothing of them", async () => {
    const ids = [other, brand.usd, brand.archived, randomUUID(), "not an id"];
    expect((await ask({ brandIds: ids })).map((a) => a.brandId)).toEqual([brand.usd]);
    expect((await goals({ brandIds: ids })).map((a) => a.brandId)).toEqual([brand.usd]);
    // Not a member, whoever's brands they name.
    expect(await ask({ userId: outsider })).toEqual([]);
    expect(await goals({ userId: outsider })).toEqual([]);
    expect(await ask({ workspaceId: B })).toEqual([]);
    expect(await ask({ workspaceId: B, userId: outsider, brandIds: ids })).toMatchObject([
      { brandId: other, ok: true },
    ]);
  });

  it("applies whatever narrows what a member sees", async () => {
    // Any narrowing in the database reaches these reads, as they run as the app role.
    await admin.query(
      `create policy narrowed on brands as restrictive for select to backcast_app using (name <> 'cad')`,
    );
    try {
      expect((await ask()).map((a) => a.brandId)).toEqual([brand.usd, brand.eur]);
      expect((await goals()).map((a) => a.brandId)).toEqual([brand.usd]);
    } finally {
      await admin.query("drop policy narrowed on brands");
    }
  });

  it("refuses a request that's wrong for every brand before reading any", async () => {
    for (const [q, why] of [
      [{ metrics: ["spend"] }, /names no source/],
      [{ metrics: ["roas@shopify"] }, /has no source shopify/],
      [{ metrics: [] }, /./],
      [{ range: { from: "2026-12-05", to: "2026-12-01" } }, /from is after to/],
      [{ currency: "dollars" }, /not a currency code/],
      [{ brandIds: Array.from({ length: 201 }, () => randomUUID()) }, /at most 200 brands/],
    ] as const) {
      await expect(ask(q as unknown as Asked), JSON.stringify(q)).rejects.toThrow(why);
    }
  });

  it("answers the other brands when one fails, without the error's text", async () => {
    const [refused] = await ask({ metrics: ["metric.no_such"], brandIds: [brand.usd] });
    expect(refused).toMatchObject({ ok: false, reason: "refused" });

    await admin.query(
      `create function explode(uuid) returns boolean language plpgsql as
         $$ begin if $1 = '${brand.cad}' then raise exception 'secret detail'; end if; return true; end $$;
       create policy exploding on connections as restrictive for select to backcast_app using (explode(brand_id))`,
    );
    try {
      const answers = await ask();
      expect(answers.map((a) => a.ok)).toEqual([true, false, true]);
      expect(answers[1]).toEqual({ brandId: brand.cad, ok: false, reason: "failed" });
      expect(errors).toHaveLength(1);
    } finally {
      await admin.query("drop policy exploding on connections; drop function explode(uuid)");
    }
  });

  it("times out a slow brand, and those not started in time", async () => {
    await admin.query(
      `create function slow(uuid) returns boolean language plpgsql volatile as
         $$ begin if $1 = '${brand.cad}' then perform pg_sleep(5); end if; return true; end $$;
       create policy slowing on connections as restrictive for select to backcast_app using (slow(brand_id))`,
    );
    try {
      const answers = await ask({}, await plugged({ statementMs: 300 }));
      expect(answers.map((a) => a.ok)).toEqual([true, false, true]);
      expect(answers[1]).toMatchObject({ reason: "timed_out" });
      expect(errors).toEqual([]);
    } finally {
      await admin.query("drop policy slowing on connections; drop function slow(uuid)");
    }
    const late = await ask({}, await plugged({ callMs: 0 }));
    expect(late.map((a) => !a.ok && a.reason)).toEqual(["timed_out", "timed_out", "timed_out"]);
  });

  it("reads a few brands at a time, across a plugin's calls", async () => {
    let open = 0;
    let most = 0;
    const counted = brandServices({
      tenant: {
        withMembership: async (...args: Parameters<typeof c.tenant.withMembership>) => {
          most = Math.max(most, ++open);
          try {
            return await c.tenant.withMembership(...args);
          } finally {
            open--;
          }
        },
      } as typeof c.tenant,
      now: () => now,
      onError: (e) => errors.push(e),
      limits: { atOnce: 1 },
    });
    const query: BrandsQuery = {
      workspaceId: A,
      userId: user,
      brandIds: [brand.usd, brand.cad, brand.eur],
      metrics: ["spend@google-ads"],
      range,
    };
    // The first read of each call lists the brands; past it, one brand at a time in all.
    await counted.query.run(query);
    expect(most).toBe(1);
    expect(await Promise.all([counted.query.run(query), counted.query.run(query)])).toHaveLength(2);
    expect(most).toBeLessThanOrEqual(3);
  });

  it("gives each brand's targets with the pace its page shows, shared ones by default", async () => {
    const [usd, cad] = await goals();
    expect(usd).toEqual({ brandId: brand.usd, ok: true, currency: "USD", targets: [] });
    if (!cad?.ok) throw new Error("the brand wasn't answered");
    expect(cad.targets.map((t) => [t.label, t.visibility])).toEqual([
      ["Click-through rate · Google Ads, Q4", "shared"],
      ["Spend · Google Ads, Q4", "shared"],
    ]);
    const [ctr, spend] = cad.targets;
    // 180 by the end of the 10th, where 310 over 31 days expects 100.
    expect(spend).toMatchObject({
      target: "310",
      actual: "180",
      pace: 1.8,
      status: "off_track",
      endsOn: "2026-12-31",
      unit: "currency",
      sources: [{ key: "google-ads", name: "Google Ads" }],
    });
    // A rate is judged as it stands: it has no pace.
    expect(ctr).toMatchObject({ target: "2", actual: "3", pace: null, status: "on_track" });

    // The same numbers as the brand page's own read.
    const page = await c.tenant.withWorkspace(A, (tx) =>
      loadRunningTargets(tx, brand.cad, range, { reader: "shared", today: "2026-12-11", now }),
    );
    const view = page.progress.get(spend?.targetId ?? "");
    if (view?.kind !== "measured") throw new Error("not measured");
    expect(view.actual).toBe(spend?.actual);
    expect(Number(view.actual) / (view.progress.expected ?? 0)).toBeCloseTo(spend?.pace ?? 0, 10);

    const internal = await goals({ brandIds: [brand.cad], reader: "internal" });
    if (!internal[0]?.ok) throw new Error("the brand wasn't answered");
    expect(internal[0].targets).toHaveLength(4);
    // A custom metric names every source it reads.
    expect(internal[0].targets.find((t) => t.metric === "metric.session_cost")).toMatchObject({
      actual: "36",
      sources: [
        { key: "ga4", name: "Google Analytics 4" },
        { key: "google-ads", name: "Google Ads" },
      ],
    });
  });

  it("says when a target's value is missing for want of a rate, not of data", async () => {
    // One row in dollars on the 9th, which has no rate into the brand's Canadian dollars.
    const move = (from: string, to: string, currency: string) =>
      admin.query(
        `update wh.ad_campaign_daily set date = $2, currency = $3 where date = $1
           and connection_id = (select id from connections where brand_id = $4 and provider = 'google-ads')`,
        [from, to, currency, brand.cad],
      );
    await move("2026-12-08", "2026-12-09", "USD");
    try {
      const [cad] = await goals({ brandIds: [brand.cad] });
      if (!cad?.ok) throw new Error("the brand wasn't answered");
      expect(cad.targets.find((t) => t.metric === "spend@google-ads")).toMatchObject({
        actual: null,
        pace: null,
        missingRates: [{ currency: "USD", date: "2026-12-09" }],
      });
      expect(cad.targets.find((t) => t.metric === "ctr@google-ads")).not.toHaveProperty(
        "missingRates",
      );
    } finally {
      await move("2026-12-09", "2026-12-08", "CAD");
    }
  });

  it("equals the brand's own query for the same days", async () => {
    const [cad] = ok(await ask({ brandIds: [brand.cad] }));
    const own = await c.tenant.withWorkspace(A, (tx) =>
      runQuery(
        tx,
        {
          brand_id: brand.cad,
          metrics: ["spend@google-ads", "ctr@google-ads"],
          ...range,
          granularity: "total",
        },
        { now },
      ),
    );
    expect(Object.fromEntries(cad?.metrics.map((m) => [m.metric, m.value]) ?? [])).toEqual(
      own.rows[0]?.values,
    );
  });

  describe("for someone held to some brands (ADR 0060)", () => {
    const hold = (role: MembershipRole, brandIds: string[] | null) =>
      c.tenant.withWorkspace(A, (tx) => setMemberAccess(tx, user, { role, brandIds }));
    afterAll(() => hold("member", null));

    it("answers for those brands, and says nothing of the others", async () => {
      await hold("member", [brand.cad]);
      expect((await ask()).map((a) => a.brandId)).toEqual([brand.cad]);
      expect(await ask({ brandIds: [brand.usd] })).toEqual([]);
      const [mine, ...rest] = await goals({ reader: "internal" });
      expect(rest).toEqual([]);
      if (!mine?.ok) throw new Error("not answered");
      expect(mine.brandId).toBe(brand.cad);
      // The team's own targets are a member's to see, in their brands.
      expect(mine.targets.map((t) => t.visibility)).toContain("internal");
    });

    it("answers a client for theirs, with shared targets whatever is asked for", async () => {
      await hold("client", [brand.cad]);
      expect(ok(await ask()).map((a) => [a.brandId, a.metrics[0]?.value])).toEqual([
        [brand.cad, "180"],
      ]);
      const [mine, ...rest] = await goals({ reader: "internal" });
      expect(rest).toEqual([]);
      if (!mine?.ok) throw new Error("not answered");
      expect(mine.targets.map((t) => t.visibility)).toEqual(["shared", "shared"]);
      expect(errors).toEqual([]);
    });
  });
});
