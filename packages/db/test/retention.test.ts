// Data retention (ADR 0025, migration 0043): which months are past a limit, and the function that
// drops one, which refuses anything else and runs for backcast_system only.
import { randomUUID } from "node:crypto";
import { keptFrom } from "@backcast/core";
import { sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  connections,
  dropExpiredPartition,
  expiredPartitions,
  KEPT_WHOLE,
  rawRecords,
  retentionCutoffs,
  retentionDryRun,
  rowKey,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const connA = randomUUID();
const connB = randomUUID();

/** The first of the month `n` months from the current one, in UTC. */
const month = (n: number) => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + n, 1))
    .toISOString()
    .slice(0, 10);
};
const suffix = (n: number) => month(n).slice(0, 7).replace("-", "");

describe.runIf(adminUrl)("data retention", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let admin: pg.Client;
  let system: pg.Client;
  const failure = (p: Promise<unknown>) =>
    p.then(
      () => null,
      (e: { code?: string; message?: string }) => e,
    );
  const children = async (parent: string) =>
    (
      await admin.query<{ name: string }>(
        `select c.relname as name from pg_inherits i join pg_class c on c.oid = i.inhrelid
         where i.inhparent = $1::regclass order by 1`,
        [parent],
      )
    ).rows.map((r) => r.name);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_retention");
    conn = connect(db.appUrl, { max: 4 });
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    system = new pg.Client({ connectionString: db.systemUrl });
    await system.connect();
    // Thirty months back through next month, in raw, one wh table, and the CRM tables.
    for (const table of [
      "raw.records",
      "wh.ad_campaign_daily",
      "wh.crm_contact_daily",
      "wh.crm_deals",
      "wh.subscriptions",
      "wh.review_daily",
      "wh.review_product_daily",
    ]) {
      await admin.query("select ensure_month_partitions($1::regclass, $2::date, $3::date)", [
        table,
        month(-30),
        month(1),
      ]);
    }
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
          provider: "shopify",
          externalAccountId: `${slug}.myshopify.com`,
          name: slug,
        });
        // One row 20 months back (past a 13-month limit) and one this month, per workspace.
        await tx.insert(rawRecords).values(
          [month(-20), month(0)].map((date, i) => ({
            workspaceId: ws,
            connectionId: c,
            stream: "orders",
            date,
            rowKey: rowKey([`o${i}`]),
            payload: { i },
            runId: randomUUID(),
          })),
        );
      });
    }
    // Strays the function must refuse: a plain table and a partitioned table outside the
    // warehouse, and a partition of a warehouse table whose name isn't its parent's.
    await admin.query(`create table wh.stray_p${suffix(-20)} (id int)`);
    await admin.query(`create table public.events (date date not null) partition by range (date)`);
    await admin.query(
      `create table public.events_p${suffix(-20)} partition of public.events
       for values from ('${month(-20)}') to ('${month(-19)}')`,
    );
    await admin.query(
      `create table wh.misnamed_p${suffix(-21)} partition of wh.ad_campaign_daily
       for values from ('1999-01-01') to ('1999-02-01')`,
    );
  });

  afterAll(async () => {
    await system?.end();
    await admin?.end();
    await conn?.close();
    await db?.drop();
  });

  it("keeps everything when neither setting is set", async () => {
    const cutoffs = retentionCutoffs({ rawMonths: null, whMonths: null });
    expect(cutoffs).toEqual({ raw: null, wh: null });
    expect(await expiredPartitions(system, cutoffs)).toEqual([]);
    expect(await retentionDryRun(system, { rawMonths: null, whMonths: null })).toContain(
      "Retention is off: nothing would be dropped.",
    );
  });

  it("lists only months entirely past each schema's own limit", async () => {
    const cutoffs = retentionCutoffs({ rawMonths: 13, whMonths: 25 });
    expect(cutoffs).toEqual({ raw: month(-12), wh: month(-24) });
    const expired = await expiredPartitions(system, cutoffs);
    const raw = expired.filter((p) => p.parent === "raw.records");
    const wh = expired.filter((p) => p.parent === "wh.ad_campaign_daily");
    // raw: 30 back through 13 back; wh: 30 back through 25 back. The current month never.
    expect(raw.map((p) => p.from)).toEqual(Array.from({ length: 18 }, (_, i) => month(i - 30)));
    expect(wh.map((p) => p.from)).toEqual(Array.from({ length: 6 }, (_, i) => month(i - 30)));
    expect(raw.every((p) => p.cutoff === month(-12) && p.to <= month(-12))).toBe(true);
    expect(wh[0]).toMatchObject({
      partition: `wh.ad_campaign_daily_p${suffix(-30)}`,
      to: month(-29),
      cutoff: month(-24),
    });
    // The misnamed partition and the strays aren't listed.
    expect(expired.map((p) => p.partition).filter((p) => !/_p\d{6}$/.test(p))).toEqual([]);
    expect(
      expired.some((p) => p.partition.includes("misnamed") || p.partition.includes("stray")),
    ).toBe(false);
  });

  it("never lists CRM deals, subscriptions or reviews, kept whole, though other CRM months go", async () => {
    expect(KEPT_WHOLE).toEqual([
      "wh.crm_deals",
      "wh.subscriptions",
      "wh.review_daily",
      "wh.review_product_daily",
    ]);
    const expired = await expiredPartitions(
      system,
      retentionCutoffs({ rawMonths: 13, whMonths: 13 }),
    );
    expect(expired.some((p) => p.parent === "wh.crm_deals")).toBe(false);
    expect(expired.some((p) => p.parent === "wh.subscriptions")).toBe(false);
    expect(expired.some((p) => p.parent.startsWith("wh.review_"))).toBe(false);
    expect(expired.filter((p) => p.parent === "wh.crm_contact_daily")).toHaveLength(18);
    expect(await retentionDryRun(system, { rawMonths: 13, whMonths: 13 })).not.toContain(
      "crm_deals",
    );
  });

  it("refuses to drop a CRM deals month even when asked, keeping it attached", async () => {
    const old = `wh.crm_deals_p${suffix(-30)}`;
    const error = await failure(dropExpiredPartition(system, old, month(-12)));
    expect(error?.message).toBe(`${old} is kept whole: retention never drops it`);
    expect(await children("wh.crm_deals")).toContain(`crm_deals_p${suffix(-30)}`);
  });

  it("refuses to drop a subscriptions month even when asked, keeping it attached", async () => {
    const old = `wh.subscriptions_p${suffix(-30)}`;
    const error = await failure(dropExpiredPartition(system, old, month(-12)));
    expect(error?.message).toBe(`${old} is kept whole: retention never drops it`);
    expect(await children("wh.subscriptions")).toContain(`subscriptions_p${suffix(-30)}`);
  });

  it("refuses to drop a reviews month even when asked, keeping it attached", async () => {
    for (const table of ["review_daily", "review_product_daily"]) {
      const old = `wh.${table}_p${suffix(-30)}`;
      const error = await failure(dropExpiredPartition(system, old, month(-12)));
      expect(error?.message).toBe(`${old} is kept whole: retention never drops it`);
      expect(await children(`wh.${table}`)).toContain(`${table}_p${suffix(-30)}`);
    }
  });

  it("the dry run lists them and drops nothing", async () => {
    const before = await children("raw.records");
    const lines = await retentionDryRun(system, { rawMonths: 13, whMonths: null });
    expect(lines[0]).toBe(`raw: 13 months, keeps from ${month(-12)}`);
    expect(lines).toContain("Would drop 18 partitions (about 0 rows):");
    expect(lines.at(-1)).toBe("Dry run: nothing was dropped.");
    expect(await children("raw.records")).toEqual(before);
  });

  it("refuses a non-partition, an unknown parent, a misnamed partition and a bad name", async () => {
    const cutoff = month(-12);
    const refused = await Promise.all(
      [
        "public.brands",
        `wh.stray_p${suffix(-20)}`,
        `public.events_p${suffix(-20)}`,
        `wh.misnamed_p${suffix(-21)}`,
        "wh.ad_campaign_daily",
        `raw.records_p${suffix(-20)}; drop table brands`,
        `records_p${suffix(-20)}`,
      ].map((name) => failure(dropExpiredPartition(system, name, cutoff))),
    );
    expect(refused.map((e) => e?.code)).toEqual(Array(7).fill("P0001"));
    expect(refused[1]?.message).toMatch(/is not a partition/);
    expect(refused[2]?.message).toMatch(/not in a warehouse schema/);
    expect(refused[3]?.message).toMatch(/not a monthly partition of a warehouse table/);
  });

  it("refuses the current month, a future month, and a cutoff inside the minimum", async () => {
    const current = await failure(
      dropExpiredPartition(system, `raw.records_p${suffix(0)}`, month(-12)),
    );
    expect(current?.message).toMatch(/is not entirely before/);
    const future = await failure(
      dropExpiredPartition(system, `raw.records_p${suffix(1)}`, month(2)),
    );
    expect(future?.message).toMatch(/inside the 13 months always kept/);
    const tooClose = await failure(
      dropExpiredPartition(system, `raw.records_p${suffix(-12)}`, month(-11)),
    );
    expect(tooClose?.message).toMatch(/inside the 13 months always kept/);
    const notPast = await failure(
      dropExpiredPartition(system, `raw.records_p${suffix(-12)}`, month(-12)),
    );
    expect(notPast?.message).toMatch(/is not entirely before/);
    expect(await children("raw.records")).toContain(`records_p${suffix(-12)}`);
  });

  it("runs for backcast_system only", async () => {
    const app = new pg.Client({ connectionString: db.appUrl });
    await app.connect();
    try {
      const e = await failure(dropExpiredPartition(app, `raw.records_p${suffix(-20)}`, month(-12)));
      expect(e?.code).toBe("42501");
    } finally {
      await app.end();
    }
  });

  it("is locked down: security definer, a pinned search_path, and EXECUTE for backcast_system alone", async () => {
    const { rows } = await admin.query<{
      definer: boolean;
      config: string[];
      app: boolean;
      system: boolean;
      everyone: boolean;
    }>(
      `select p.prosecdef as definer, p.proconfig as config,
         has_function_privilege('backcast_app', p.oid, 'execute') as app,
         has_function_privilege('backcast_system', p.oid, 'execute') as system,
         exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                 where a.grantee = 0) as everyone
       from pg_proc p where p.oid = 'public.drop_expired_partition(text, date)'::regprocedure`,
    );
    expect(rows).toEqual([
      {
        definer: true,
        config: expect.arrayContaining(["search_path=pg_catalog, pg_temp", "lock_timeout=2s"]),
        app: false,
        system: true,
        everyone: false,
      },
    ]);
  });

  it("gives up after two seconds behind a long read, leaving the month attached, then drops it", async () => {
    const name = `raw.records_p${suffix(-21)}`;
    const reader = new pg.Client({ connectionString: db.url });
    await reader.connect();
    try {
      // A long read on the parent holds a lock the detach must wait for.
      await reader.query("begin");
      await reader.query("select count(*) from raw.records");
      const started = Date.now();
      const busy = await failure(dropExpiredPartition(system, name, month(-12)));
      expect(busy?.code).toBe("55P03");
      expect(Date.now() - started).toBeLessThan(10_000);
      expect(await children("raw.records")).toContain(`records_p${suffix(-21)}`);
      await reader.query("commit");
      // Tried again once the read is done, it goes.
      await expect(dropExpiredPartition(system, name, month(-12))).resolves.toMatchObject({
        from: month(-21),
      });
      expect(await children("raw.records")).not.toContain(`records_p${suffix(-21)}`);
    } finally {
      await reader.end();
    }
  });

  it("drops a month past the limit, and every workspace keeps only its own other rows", async () => {
    const dropped = await dropExpiredPartition(system, `raw.records_p${suffix(-20)}`, month(-12));
    expect(dropped).toMatchObject({
      parent: "raw.records",
      from: month(-20),
      to: month(-19),
    });
    expect(await children("raw.records")).not.toContain(`records_p${suffix(-20)}`);
    for (const [ws, c] of [
      [A, connA],
      [B, connB],
    ] as const) {
      const rows = await conn.tenant.withWorkspace(ws, (tx) =>
        tx.select({ c: rawRecords.connectionId, date: rawRecords.date }).from(rawRecords),
      );
      expect(rows).toEqual([{ c, date: month(0) }]);
    }
    // Nothing with no workspace set, as before.
    const none = await conn.tenant.withWorkspace(A, (tx) =>
      tx.execute(sql`select count(*)::int as n from raw.records where workspace_id <> ${A}`),
    );
    expect(none.rows).toEqual([{ n: 0 }]);
    // The month is gone: dropping it again is refused.
    const again = await failure(
      dropExpiredPartition(system, `raw.records_p${suffix(-20)}`, month(-12)),
    );
    expect(again?.message).toMatch(/is not a partition/);
  });

  it("agrees with keptFrom on the oldest month kept", () => {
    expect(keptFrom(13)).toBe(month(-12));
    expect(keptFrom(25)).toBe(month(-24));
  });
});
