import { randomUUID } from "node:crypto";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { allTables, ensureRoles, loadMigrations, migrateDown, migrateUp } from "../src/index.ts";
import { adminUrl, freshDatabase } from "./support.ts";

// Every schema the migrations write to. Partitions are left out: they come and go with the data.
const SCHEMAS = ["public", "raw", "wh", "agg"];

/** Tables as schema.name, without the migrations ledger or partitions. */
/** The migrations up to and including `id`. */
const through = (id: string) => loadMigrations().filter((m) => m.id <= id);

async function publicTables(c: pg.Client): Promise<string[]> {
  const { rows } = await c.query<{ name: string }>(
    `select n.nspname || '.' || c.relname as name
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = any($1) and c.relkind in ('r', 'p') and not c.relispartition
       and c.relname <> 'schema_migrations'
     order by 1`,
    [SCHEMAS],
  );
  return rows.map((r) => r.name);
}

const qualified = (table: PgTable) => {
  const config = getTableConfig(table);
  return `${config.schema ?? "public"}.${config.name}`;
};

// Each test migrates down past its migration and up again: well under a second alone, but on a
// busy CI runner a walk down to an early migration and back passed the 5s default (#545).
describe.runIf(adminUrl)("migrations", { timeout: 60_000 }, () => {
  let db: { url: string; drop: () => Promise<void> };
  let c: pg.Client;

  beforeAll(async () => {
    db = await freshDatabase("backcast_migrations");
    c = new pg.Client({ connectionString: db.url });
    await c.connect();
    await ensureRoles(c);
    // A table's policies but for the brand and client ones, which 0122 and 0123 add to every table
    // that needs them and system-policies.test.ts checks: each test here is about its own migration.
    await c.query(`create temp view own_policies as select * from pg_policies
      where policyname !~ '^(brand|client)_scope'`);
  });

  afterAll(async () => {
    await c?.end();
    await db?.drop();
  });

  it("ensureRoles survives running in several sessions at once", async () => {
    const sessions = await Promise.all(
      Array.from({ length: 6 }, async () => {
        const s = new pg.Client({ connectionString: db.url });
        await s.connect();
        return s;
      }),
    );
    try {
      await Promise.all(sessions.map((s) => ensureRoles(s, { app: "test-only-app-password" })));
    } finally {
      await Promise.all(sessions.map((s) => s.end()));
    }
  });

  it("every migration has an up and a down", () => {
    for (const m of loadMigrations()) {
      expect(m.up.trim(), `${m.id} up.sql`).not.toBe("");
      expect(m.down.trim(), `${m.id} down.sql`).not.toBe("");
    }
  });

  it("applies up, reverts down to nothing, and applies up again", async () => {
    const all = loadMigrations().map((m) => m.id);
    expect(await migrateUp(c)).toEqual(all);
    expect(await migrateUp(c)).toEqual([]);
    expect((await publicTables(c)).length).toBeGreaterThan(0);

    expect(await migrateDown(c)).toEqual([...all].reverse());
    expect(await publicTables(c)).toEqual([]);

    expect(await migrateUp(c)).toEqual(all);
    // Every migration three times over: about 2s alone, but it passed the 5s default on a busy CI
    // runner (holding 0.19.0), and it grows with each migration.
  }, 60_000);

  it("0024 marks efforts merged before it as merged", async () => {
    await migrateDown(c, "0023_shopify_redactions");
    const ws = "00000000-0000-4000-8000-000000000001";
    const brand = "00000000-0000-4000-8000-000000000002";
    const conn = "00000000-0000-4000-8000-000000000003";
    const [merged, single] = [
      "00000000-0000-4000-8000-000000000004",
      "00000000-0000-4000-8000-000000000005",
    ];
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0022')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    await c.query(
      `insert into connections (workspace_id, id, brand_id, provider, external_account_id, name)
       values ($1, $2, $3, 'meta-ads', 'act_1', 'a')`,
      [ws, conn, brand],
    );
    for (const id of [merged, single]) {
      await c.query(
        `insert into efforts (workspace_id, id, brand_id, name, channel, origin)
         values ($1, $2, $3, 'e', 'paid_social', 'discovered')`,
        [ws, id, brand],
      );
    }
    for (const [external, effort] of [
      ["1", merged],
      ["2", merged],
      ["3", single],
    ]) {
      await c.query(
        `insert into effort_links (workspace_id, brand_id, connection_id, object_type, external_id, effort_id)
         values ($1, $2, $3, 'ad_campaign', $4, $5)`,
        [ws, brand, conn, external, effort],
      );
    }
    expect(await migrateUp(c)).toContain("0024_effort_merged");
    const { rows } = await c.query<{ id: string; merged: boolean }>(
      "select id, merged from efforts order by id",
    );
    expect(rows).toEqual([
      { id: merged, merged: true },
      { id: single, merged: false },
    ]);
    await c.query("delete from workspaces where id = $1", [ws]);
  });

  it("0031 keeps a stream's last error as a fixed code with its time, and reverts", async () => {
    const ws = "00000000-0000-4000-8000-000000000011";
    const brand = "00000000-0000-4000-8000-000000000012";
    const conn = "00000000-0000-4000-8000-000000000013";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0031')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    await c.query(
      `insert into connections (workspace_id, id, brand_id, provider, external_account_id, name)
       values ($1, $2, $3, 'meta-ads', 'act_1', 'a')`,
      [ws, conn, brand],
    );
    const insert = (stream: string, error: string | null, at: string | null) =>
      c.query(
        `insert into sync_state (workspace_id, connection_id, stream, last_error, last_error_at)
         values ($1, $2, $3, $4, $5)`,
        [ws, conn, stream, error, at],
      );
    try {
      await insert("ok", null, null);
      await insert("failed", "access_denied", "2026-12-01T00:00:00Z");
      // Free text, such as a platform's message, is refused, as is a code without its time.
      await expect(
        insert("text", "Error: token abc123 rejected", "2026-12-01T00:00:00Z"),
      ).rejects.toThrow(/check constraint/);
      await expect(insert("untimed", "held", null)).rejects.toThrow(/sync_state_last_error_at/);

      const down = loadMigrations().find((m) => m.id === "0031_sync_errors");
      if (!down) throw new Error("0031_sync_errors is missing");
      await c.query(down.down);
      const { rows } = await c.query<{ name: string }>(
        `select attname as name from pg_attribute
         where attrelid = 'sync_state'::regclass and attname like 'last_error%' and not attisdropped`,
      );
      expect(rows).toEqual([]);
      await c.query(down.up);
    } finally {
      await c.query("delete from workspaces where id = $1", [ws]);
    }
  });

  it("0033 keeps a removed connection off, and its down deletes removed connections", async () => {
    const ws = "00000000-0000-4000-8000-000000000021";
    const brand = "00000000-0000-4000-8000-000000000022";
    const [live, removed] = [
      "00000000-0000-4000-8000-000000000023",
      "00000000-0000-4000-8000-000000000024",
    ];
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0033')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    const insert = (id: string, account: string, removedAt: string | null, on: boolean) =>
      c.query(
        `insert into connections (workspace_id, id, brand_id, provider, external_account_id, name,
           enabled, in_reports, removed_at)
         values ($1, $2, $3, 'meta-ads', $4, 'a', $5, $5, $6)`,
        [ws, id, brand, account, on, removedAt],
      );
    await insert(live, "act_1", null, true);
    await insert(removed, "act_2", new Date().toISOString(), false);
    // A removed connection never loads data or answers a query again.
    await expect(
      c.query("update connections set in_reports = true where id = $1", [removed]),
    ).rejects.toThrow(/connections_removed_off/);
    const migration = loadMigrations().find((m) => m.id === "0033_connection_removed");
    if (!migration) throw new Error("0033_connection_removed is missing");
    await c.query(migration.down);
    const { rows } = await c.query<{ id: string }>(
      "select id from connections where workspace_id = $1",
      [ws],
    );
    expect(rows).toEqual([{ id: live }]);
    await c.query(migration.up);
    await c.query("delete from workspaces where id = $1", [ws]);
  });

  it("0036 adds share links with row level security, and its down takes them away", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0036");
    await migrateDown(c, before.at(-1) ?? null);
    expect(await publicTables(c)).not.toContain("public.share_links");
    expect(await migrateUp(c)).toContain("0036_share_links");
    const { rows } = await c.query<{ policy: string }>(
      "select policyname as policy from own_policies where tablename = 'share_links' order by 1",
    );
    expect(rows.map((r) => r.policy)).toEqual(["system_all", "workspace_isolation"]);
    const { rows: rls } = await c.query<{ on: boolean; forced: boolean }>(
      "select relrowsecurity as on, relforcerowsecurity as forced from pg_class where oid = 'share_links'::regclass",
    );
    expect(rls).toEqual([{ on: true, forced: true }]);
    await migrateDown(c, before.at(-1) ?? null);
    expect(await publicTables(c)).not.toContain("public.share_links");
    await migrateUp(c);
  });

  it("0066 adds GA4's items and users tables, and its down takes them away", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0066");
    const tables = [
      "wh.web_item_daily",
      "wh.web_users_daily",
      "wh.web_users_monthly",
      "wh.web_users_weekly",
    ];
    await migrateDown(c, before.at(-1) ?? null);
    for (const t of tables) expect(await publicTables(c)).not.toContain(t);
    expect(await migrateUp(c)).toContain("0066_ga4_items_and_users");
    for (const t of tables) {
      expect(await publicTables(c)).toContain(t);
      const { rows } = await c.query<{ policy: string }>(
        "select policyname as policy from own_policies where tablename = $1 order by 1",
        [t.slice("wh.".length)],
      );
      expect(
        rows.map((r) => r.policy),
        t,
      ).toEqual(["system_all", "workspace_isolation"]);
      const { rows: rls } = await c.query<{ on: boolean; forced: boolean }>(
        `select relrowsecurity as on, relforcerowsecurity as forced from pg_class where oid = '${t}'::regclass`,
      );
      expect(rls, t).toEqual([{ on: true, forced: true }]);
    }
    await migrateDown(c, before.at(-1) ?? null);
    for (const t of tables) expect(await publicTables(c)).not.toContain(t);
    await migrateUp(c);
  });

  it("0063 widens GA4's base report and adds its re-cuts, and its down takes them away", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0063");
    const recuts = [
      "wh.web_campaign_daily",
      "wh.web_device_daily",
      "wh.web_event_daily",
      "wh.web_landing_page_daily",
      "wh.web_page_daily",
    ];
    const funnel = async () =>
      (
        await c.query<{ column: string }>(
          `select table_name || '.' || column_name as column from information_schema.columns
           where table_schema = 'wh' and table_name in ('web_sessions_daily', 'web_geo_daily')
             and column_name in ('new_users', 'purchase_revenue', 'event_value') order by 1`,
        )
      ).rows.map((r) => r.column);
    await migrateDown(c, before.at(-1) ?? null);
    for (const t of recuts) expect(await publicTables(c)).not.toContain(t);
    expect(await funnel()).toEqual([]);
    expect(await migrateUp(c)).toContain("0063_ga4_wider_data");
    for (const t of recuts) {
      expect(await publicTables(c)).toContain(t);
      const name = t.slice("wh.".length);
      const { rows } = await c.query<{ policy: string }>(
        "select policyname as policy from own_policies where tablename = $1 order by 1",
        [name],
      );
      expect(
        rows.map((r) => r.policy),
        t,
      ).toEqual(["system_all", "workspace_isolation"]);
      const { rows: rls } = await c.query<{ on: boolean; forced: boolean }>(
        `select relrowsecurity as on, relforcerowsecurity as forced from pg_class where oid = '${t}'::regclass`,
      );
      expect(rls, t).toEqual([{ on: true, forced: true }]);
    }
    expect(await funnel()).toEqual([
      "web_geo_daily.new_users",
      "web_geo_daily.purchase_revenue",
      "web_sessions_daily.event_value",
      "web_sessions_daily.new_users",
      "web_sessions_daily.purchase_revenue",
    ]);
    await migrateDown(c, before.at(-1) ?? null);
    for (const t of recuts) expect(await publicTables(c)).not.toContain(t);
    expect(await funnel()).toEqual([]);
    await migrateUp(c);
  });

  it("0061 adds places to GA4 sessions and Shopify orders, and its down takes them away", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0061");
    const placeColumns = async () =>
      (
        await c.query<{ column: string }>(
          `select table_name || '.' || column_name as column from information_schema.columns
           where table_schema = 'wh' and table_name in ('shopify_orders', 'shopify_sales')
             and column_name in ('country_code', 'region_code', 'region') order by 1`,
        )
      ).rows.map((r) => r.column);
    await migrateDown(c, before.at(-1) ?? null);
    expect(await publicTables(c)).not.toContain("wh.web_geo_daily");
    expect(await placeColumns()).toEqual([]);
    expect(await migrateUp(c)).toContain("0061_region_and_country");
    expect(await publicTables(c)).toContain("wh.web_geo_daily");
    expect(await placeColumns()).toEqual([
      "shopify_orders.country_code",
      "shopify_orders.region",
      "shopify_orders.region_code",
      "shopify_sales.country_code",
      "shopify_sales.region",
      "shopify_sales.region_code",
    ]);
    const { rows } = await c.query<{ policy: string }>(
      "select policyname as policy from own_policies where tablename = 'web_geo_daily' order by 1",
    );
    expect(rows.map((r) => r.policy)).toEqual(["system_all", "workspace_isolation"]);
    const { rows: rls } = await c.query<{ on: boolean; forced: boolean }>(
      "select relrowsecurity as on, relforcerowsecurity as forced from pg_class where oid = 'wh.web_geo_daily'::regclass",
    );
    expect(rls).toEqual([{ on: true, forced: true }]);
    await migrateDown(c, before.at(-1) ?? null);
    expect(await publicTables(c)).not.toContain("wh.web_geo_daily");
    await migrateUp(c);
  });

  it("0062 adds lead actions with row level security, and its down takes them away", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0062");
    await migrateDown(c, before.at(-1) ?? null);
    expect(await publicTables(c)).not.toContain("public.brand_lead_actions");
    expect(await migrateUp(c)).toContain("0062_lead_actions");
    const { rows } = await c.query<{ policy: string }>(
      "select policyname as policy from own_policies where tablename = 'brand_lead_actions' order by 1",
    );
    expect(rows.map((r) => r.policy)).toEqual(["system_all", "workspace_isolation"]);
    const { rows: rls } = await c.query<{ on: boolean; forced: boolean }>(
      "select relrowsecurity as on, relforcerowsecurity as forced from pg_class where oid = 'brand_lead_actions'::regclass",
    );
    expect(rls).toEqual([{ on: true, forced: true }]);
    const { rows: grants } = await c.query<{ grantee: string; privilege: string }>(
      `select grantee, privilege_type as privilege from information_schema.role_table_grants
       where table_name = 'brand_lead_actions' and grantee in ('backcast_app', 'backcast_system')
       order by 1, 2`,
    );
    expect(grants).toEqual(
      ["backcast_app", "backcast_system"].flatMap((grantee) =>
        ["DELETE", "INSERT", "SELECT", "UPDATE"].map((privilege) => ({ grantee, privilege })),
      ),
    );
    await migrateDown(c, before.at(-1) ?? null);
    expect(await publicTables(c)).not.toContain("public.brand_lead_actions");
    await migrateUp(c);
  });

  it("0095 adds Can draft to API keys, off, and its down drops it", async () => {
    const column = async () =>
      (
        await c.query<{ d: string | null }>(
          `select column_default as d from information_schema.columns
           where table_name = 'api_keys' and column_name = 'can_draft'`,
        )
      ).rows;
    await migrateDown(c, "0094_ai_drafts");
    expect(await column()).toEqual([]);
    expect(await migrateUp(c)).toContain("0095_api_key_can_draft");
    expect(await column()).toEqual([{ d: "false" }]);
  });

  it("0094 adds AI drafts with a person's row level security, and its down takes them away", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0094");
    await migrateDown(c, before.at(-1) ?? null);
    expect(await publicTables(c)).not.toContain("public.ai_drafts");
    expect(await migrateUp(c)).toContain("0094_ai_drafts");
    const { rows } = await c.query<{ policy: string }>(
      "select policyname as policy from own_policies where tablename = 'ai_drafts' order by 1",
    );
    expect(rows.map((r) => r.policy)).toEqual(["person_or_accepted", "system_all"]);
    const { rows: rls } = await c.query<{ on: boolean; forced: boolean }>(
      "select relrowsecurity as on, relforcerowsecurity as forced from pg_class where oid = 'ai_drafts'::regclass",
    );
    expect(rls).toEqual([{ on: true, forced: true }]);
    const { rows: grants } = await c.query<{ grantee: string; privilege: string }>(
      `select grantee, privilege_type as privilege from information_schema.role_table_grants
       where table_name = 'ai_drafts' and grantee in ('backcast_app', 'backcast_system')
       order by 1, 2`,
    );
    expect(grants).toEqual([
      ...["INSERT", "SELECT", "UPDATE"].map((privilege) => ({
        grantee: "backcast_app",
        privilege,
      })),
      ...["DELETE", "SELECT", "UPDATE"].map((privilege) => ({
        grantee: "backcast_system",
        privilege,
      })),
    ]);
    await migrateDown(c, before.at(-1) ?? null);
    expect(await publicTables(c)).not.toContain("public.ai_drafts");
    await migrateUp(c);
  });

  it("0065 adds ad detail tables and counts, fills counts from raw, and its down drops them", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0065");
    const detail = [
      "wh.ad_daily",
      "wh.ad_detail_action_daily",
      "wh.ad_device_action_daily",
      "wh.ad_device_daily",
      "wh.ad_group_daily",
      "wh.ad_groups",
      "wh.ad_keyword_daily",
      "wh.ad_keywords",
      "wh.ad_search_share_daily",
      "wh.ad_search_term_daily",
      "wh.ads",
    ];
    const newColumns = async () =>
      (
        await c.query<{ column: string }>(
          `select column_name as column from information_schema.columns
           where table_schema = 'wh' and table_name = 'ad_campaign_daily'
             and column_name in ('all_conversions', 'link_clicks', 'video_views_2s', 'video_p100')
           order by 1`,
        )
      ).rows.map((r) => r.column);
    await migrateDown(c, before.at(-1) ?? null);
    for (const t of detail) expect(await publicTables(c)).not.toContain(t);
    expect(await newColumns()).toEqual([]);

    const ws = "00000000-0000-4000-8000-000000000065";
    const brand = "00000000-0000-4000-8000-000000000165";
    const conn = {
      tiktok: "00000000-0000-4000-8000-000000000265",
      linkedin: "00000000-0000-4000-8000-000000000365",
      google: "00000000-0000-4000-8000-000000000465",
    };
    const run = "00000000-0000-4000-8000-000000000565";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'w-0065')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    for (const [provider, id] of [
      ["tiktok-ads", conn.tiktok],
      ["linkedin-ads", conn.linkedin],
      ["google-ads", conn.google],
    ] as const) {
      await c.query(
        `insert into connections (workspace_id, id, brand_id, provider, external_account_id, name)
         values ($1, $2, $3, $4, $5, 'c')`,
        [ws, id, brand, provider, id],
      );
    }
    for (const table of ["wh.ad_campaign_daily", "raw.records"]) {
      await c.query(
        `select ensure_month_partitions('${table}'::regclass, '2026-03-01', '2026-03-31')`,
      );
    }
    for (const id of Object.values(conn)) {
      await c.query(
        `insert into wh.ad_campaign_daily (workspace_id, connection_id, date, campaign_id, source_tz,
           currency, impressions, clicks, spend, run_id)
         values ($1, $2, '2026-03-02', 'c1', 'UTC', 'USD', 100, 5, 10, $3)`,
        [ws, id, run],
      );
    }
    const land = (id: string, payload: object) =>
      c.query(
        `insert into raw.records (workspace_id, connection_id, stream, date, row_key, payload, run_id)
         values ($1, $2, 'campaign_report_daily', '2026-03-02', '["c1"]', $3, $4)`,
        [ws, id, JSON.stringify({ date: "2026-03-02", campaignId: "c1", ...payload }), run],
      );
    await land(conn.tiktok, { videoWatched2s: 50, videoWatched6s: 20, videoViewsP100: 8 });
    await land(conn.linkedin, { landingPageClicks: 4 });
    // Google's rows aren't read: none of these fields is in its raw rows.
    await land(conn.google, { landingPageClicks: 99 });

    expect(await migrateUp(c)).toContain("0065_ad_detail");
    for (const t of detail) expect(await publicTables(c)).toContain(t);
    expect(await newColumns()).toEqual([
      "all_conversions",
      "link_clicks",
      "video_p100",
      "video_views_2s",
    ]);
    const { rows } = await c.query(
      `select connection_id, link_clicks, video_views_2s, video_views_6s, video_p100
       from wh.ad_campaign_daily where workspace_id = $1 order by connection_id`,
      [ws],
    );
    expect(rows).toEqual([
      {
        connection_id: conn.tiktok,
        link_clicks: null,
        video_views_2s: "50",
        video_views_6s: "20",
        video_p100: "8.000000",
      },
      {
        connection_id: conn.linkedin,
        link_clicks: "4",
        video_views_2s: null,
        video_views_6s: null,
        video_p100: null,
      },
      {
        connection_id: conn.google,
        link_clicks: null,
        video_views_2s: null,
        video_views_6s: null,
        video_p100: null,
      },
    ]);
    for (const t of detail) {
      const { rows: policies } = await c.query<{ policy: string }>(
        `select policyname as policy from own_policies
         where schemaname = 'wh' and tablename = $1 order by 1`,
        [t.slice(3)],
      );
      expect(policies.map((r) => r.policy)).toEqual(["system_all", "workspace_isolation"]);
    }

    await migrateDown(c, before.at(-1) ?? null);
    for (const t of detail) expect(await publicTables(c)).not.toContain(t);
    expect(await newColumns()).toEqual([]);
    await c.query("delete from workspaces where id = $1", [ws]);
    await migrateUp(c);
  });

  it("0064 adds products to Shopify sale lines, and its down takes them away", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0064");
    const productColumns = async () =>
      (
        await c.query<{ column: string }>(
          `select column_name as column from information_schema.columns
           where table_schema = 'wh' and table_name = 'shopify_sales'
             and column_name in ('product_id', 'product_title', 'variant_title', 'vendor', 'sku',
               'product_type') order by 1`,
        )
      ).rows.map((r) => r.column);
    await migrateDown(c, before.at(-1) ?? null);
    expect(await productColumns()).toEqual([]);
    expect(await migrateUp(c)).toContain("0064_shopify_products");
    expect(await productColumns()).toEqual([
      "product_id",
      "product_title",
      "product_type",
      "sku",
      "variant_title",
      "vendor",
    ]);
    await migrateDown(c, before.at(-1) ?? null);
    expect(await productColumns()).toEqual([]);
    await migrateUp(c);
  });

  it("0067 adds attribution to Shopify orders and sales, and its down takes it away", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0067");
    const count = async () =>
      Number(
        (
          await c.query<{ n: string }>(
            `select count(*) as n from information_schema.columns
             where table_schema = 'wh' and table_name in ('shopify_orders', 'shopify_sales')
               and column_name in ('customer_order_index', 'customer_type', 'sales_channel',
                 'discount_code', 'landing_path', 'referring_host', 'visit_source', 'utm_source',
                 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term')`,
          )
        ).rows[0]?.n,
      );
    await migrateDown(c, before.at(-1) ?? null);
    expect(await count()).toBe(0);
    expect(await migrateUp(c)).toContain("0067_shopify_order_attribution");
    expect(await count()).toBe(24);
    // A customer type always agrees with its order index.
    const { rows } = await c.query<{ name: string }>(
      `select conname as name from pg_constraint
       where conname in ('shopify_orders_customer_type', 'shopify_sales_customer_type') order by 1`,
    );
    expect(rows.map((r) => r.name)).toEqual([
      "shopify_orders_customer_type",
      "shopify_sales_customer_type",
    ]);
    await migrateDown(c, before.at(-1) ?? null);
    expect(await count()).toBe(0);
    await migrateUp(c);
  });

  it("0070 adds the customer key to Shopify sales, and its down takes it away", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0070");
    const state = async () => {
      const column = await c.query(
        `select 1 from information_schema.columns
         where table_schema = 'wh' and table_name = 'shopify_sales' and column_name = 'customer_key'`,
      );
      const indexes = await c.query<{ name: string }>(
        `select indexname as name from pg_indexes where schemaname in ('wh', 'raw')
           and indexname in ('shopify_sales_customer_idx', 'shopify_orders_workspace_customer_idx',
                             'records_customer_key_idx')
         order by 1`,
      );
      const erasures = await publicTables(c);
      return {
        column: column.rowCount,
        indexes: indexes.rows.map((r) => r.name),
        erasures: erasures.includes("public.pseudonym_erasures"),
      };
    };
    await migrateDown(c, before.at(-1) ?? null);
    expect(await state()).toEqual({ column: 0, indexes: [], erasures: false });
    expect(await migrateUp(c)).toContain("0070_shopify_customer_key");
    expect(await state()).toEqual({
      column: 1,
      indexes: [
        "records_customer_key_idx",
        "shopify_orders_workspace_customer_idx",
        "shopify_sales_customer_idx",
      ],
      erasures: true,
    });
    // Only a pseudonym fits: a raw Shopify id is refused.
    const { rows: checks } = await c.query<{ def: string }>(
      `select pg_get_constraintdef(oid) as def from pg_constraint
       where conrelid = 'wh.shopify_sales'::regclass and pg_get_constraintdef(oid) like '%customer_key%'`,
    );
    expect(checks.map((r) => r.def)).toEqual([expect.stringContaining("[0-9a-f]{64}")]);
    await migrateDown(c, before.at(-1) ?? null);
    expect(await state()).toEqual({ column: 0, indexes: [], erasures: false });
    await migrateUp(c);
  });

  // Before 0069's and 0037's tests, whose downs and ups put back their own lists of kinds.
  it("0077 takes Microsoft apps, and its down removes them", async () => {
    const ws = "00000000-0000-4000-8000-000000000077";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0077')", [ws]);
    const add = (kind: string, clientId: string) =>
      c.query(
        `insert into platform_apps (workspace_id, id, kind, label, client_id, sealed)
         values ($1, gen_random_uuid(), $2, 'app', $3, 'tv1.1.sealed')`,
        [ws, kind, clientId],
      );
    const kinds = async () =>
      (
        await c.query<{ kind: string }>(
          "select kind from platform_apps where workspace_id = $1 order by kind",
          [ws],
        )
      ).rows.map((r) => r.kind);
    await add("microsoft", "00000000-0000-4000-8000-00000000c11e");
    await add("klaviyo", "klaviyo-client-77");
    const migration = loadMigrations().find((m) => m.id === "0077_microsoft_apps");
    if (!migration) throw new Error("0077_microsoft_apps is missing");
    await c.query(migration.down);
    // The apps go; every other kind stays allowed.
    expect(await kinds()).toEqual(["klaviyo"]);
    await expect(add("microsoft", "other-client")).rejects.toThrow(/platform_apps_kind_check/);
    await add("hubspot", "hubspot-client-77");
    await c.query(migration.up);
    await add("microsoft", "other-client");
    expect(await kinds()).toEqual(["hubspot", "klaviyo", "microsoft"]);
    await expect(add("google-ads", "x")).rejects.toThrow(/platform_apps_kind_check/);
    await c.query("delete from workspaces where id = $1", [ws]);
  });

  it("0075 adds deletion to workspaces and the tombstone table, and its down drops both", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0075");
    await migrateDown(c, before.at(-1) ?? null);
    const ws = "00000000-0000-4000-8000-000000000075";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'w-0075')", [ws]);
    const columns = async () =>
      (
        await c.query<{ name: string }>(
          "select column_name as name from information_schema.columns where table_name = 'workspaces' and column_name like 'delet%' order by 1",
        )
      ).rows.map((r) => r.name);
    expect(await columns()).toEqual([]);
    expect(await publicTables(c)).not.toContain("public.workspace_deletions");

    expect(await migrateUp(c)).toContain("0075_workspace_deletion");
    expect(await columns()).toEqual([
      "delete_after",
      "deletion_announced_at",
      "deletion_origin",
      "deletion_requested_at",
      "deletion_requested_by",
      "deletion_started_at",
    ]);
    // Nothing is scheduled for a workspace already here.
    const { rows } = await c.query("select delete_after from workspaces where id = $1", [ws]);
    expect(rows).toEqual([{ delete_after: null }]);
    // A request has its time and origin, or none of them.
    await expect(
      c.query("update workspaces set delete_after = now() where id = $1", [ws]),
    ).rejects.toThrow(/workspaces_deletion/);
    await expect(
      c.query(
        "update workspaces set delete_after = now(), deletion_requested_at = now() where id = $1",
        [ws],
      ),
    ).rejects.toThrow(/workspaces_deletion/);
    await c.query(
      "update workspaces set delete_after = now(), deletion_requested_at = now(), deletion_origin = 'host' where id = $1",
      [ws],
    );
    const { rows: policies } = await c.query<{ policy: string }>(
      "select policyname as policy from own_policies where tablename = 'workspace_deletions'",
    );
    expect(policies.map((r) => r.policy)).toEqual(["system_all"]);
    const { rows: rls } = await c.query<{ on: boolean; forced: boolean }>(
      "select relrowsecurity as on, relforcerowsecurity as forced from pg_class where oid = 'public.workspace_deletions'::regclass",
    );
    expect(rls).toEqual([{ on: true, forced: true }]);
    const { rows: grants } = await c.query<{ grantee: string }>(
      "select distinct grantee from information_schema.role_table_grants where table_name = 'workspace_deletions' and grantee like 'backcast_%'",
    );
    expect(grants.map((g) => g.grantee)).toEqual(["backcast_system"]);

    await migrateDown(c, before.at(-1) ?? null);
    expect(await columns()).toEqual([]);
    expect(await publicTables(c)).not.toContain("public.workspace_deletions");
    const { rows: kept } = await c.query("select slug from workspaces where id = $1", [ws]);
    expect(kept).toEqual([{ slug: "w-0075" }]);
    await c.query("delete from workspaces where id = $1", [ws]);
    await migrateUp(c);
  });

  it("0072 adds the social traffic table with row level security, and its down drops it", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0072");
    await migrateDown(c, before.at(-1) ?? null);
    expect(await publicTables(c)).not.toContain("wh.social_traffic_daily");
    expect(await migrateUp(c)).toContain("0072_wh_social_traffic");
    expect(await publicTables(c)).toContain("wh.social_traffic_daily");
    const { rows } = await c.query<{ policy: string }>(
      "select policyname as policy from own_policies where schemaname = 'wh' and tablename = 'social_traffic_daily' order by 1",
    );
    expect(rows.map((r) => r.policy)).toEqual(["system_all", "workspace_isolation"]);
    const { rows: rls } = await c.query<{ on: boolean; forced: boolean }>(
      "select relrowsecurity as on, relforcerowsecurity as forced from pg_class where oid = 'wh.social_traffic_daily'::regclass",
    );
    expect(rls).toEqual([{ on: true, forced: true }]);
    await migrateDown(c, before.at(-1) ?? null);
    expect(await publicTables(c)).not.toContain("wh.social_traffic_daily");
    await migrateUp(c);
  });

  it("0071 adds the organic social tables with row level security, and its down drops them", async () => {
    const tables = [
      "wh.social_account_daily",
      "wh.social_account_snapshot",
      "wh.social_accounts",
      "wh.social_post_daily",
      "wh.social_posts",
    ];
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0071");
    await migrateDown(c, before.at(-1) ?? null);
    expect((await publicTables(c)).filter((t) => tables.includes(t))).toEqual([]);
    expect(await migrateUp(c)).toContain("0071_wh_social");
    expect((await publicTables(c)).filter((t) => tables.includes(t)).sort()).toEqual(tables);
    for (const table of tables) {
      const name = table.slice("wh.".length);
      const { rows } = await c.query<{ policy: string }>(
        "select policyname as policy from own_policies where schemaname = 'wh' and tablename = $1 order by 1",
        [name],
      );
      expect(rows.map((r) => r.policy)).toEqual(["system_all", "workspace_isolation"]);
      const { rows: rls } = await c.query<{ on: boolean; forced: boolean }>(
        "select relrowsecurity as on, relforcerowsecurity as forced from pg_class where oid = $1::regclass",
        [table],
      );
      expect(rls).toEqual([{ on: true, forced: true }]);
    }
    await migrateDown(c, before.at(-1) ?? null);
    expect((await publicTables(c)).filter((t) => tables.includes(t))).toEqual([]);
    await migrateUp(c);
  });

  it("0068 adds the reach table with row level security, and its down drops it", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0068");
    await migrateDown(c, before.at(-1) ?? null);
    expect(await publicTables(c)).not.toContain("wh.ad_reach");
    expect(await migrateUp(c)).toContain("0068_ad_reach");
    expect(await publicTables(c)).toContain("wh.ad_reach");
    const { rows } = await c.query<{ policy: string }>(
      "select policyname as policy from own_policies where schemaname = 'wh' and tablename = 'ad_reach' order by 1",
    );
    expect(rows.map((r) => r.policy)).toEqual(["system_all", "workspace_isolation"]);
    const { rows: rls } = await c.query<{ on: boolean; forced: boolean }>(
      "select relrowsecurity as on, relforcerowsecurity as forced from pg_class where oid = 'wh.ad_reach'::regclass",
    );
    expect(rls).toEqual([{ on: true, forced: true }]);
    await migrateDown(c, before.at(-1) ?? null);
    expect(await publicTables(c)).not.toContain("wh.ad_reach");
    await migrateUp(c);
  });

  it("0059 adds operate-as sessions with row level security, and its down takes them away", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0059");
    await migrateDown(c, before.at(-1) ?? null);
    expect(await publicTables(c)).not.toContain("public.operate_as_sessions");
    expect(await migrateUp(c)).toContain("0059_operate_as");
    const { rows } = await c.query<{ policy: string }>(
      "select policyname as policy from own_policies where tablename = 'operate_as_sessions' order by 1",
    );
    expect(rows.map((r) => r.policy)).toEqual(["system_all", "workspace_isolation"]);
    const { rows: rls } = await c.query<{ on: boolean; forced: boolean }>(
      "select relrowsecurity as on, relforcerowsecurity as forced from pg_class where oid = 'operate_as_sessions'::regclass",
    );
    expect(rls).toEqual([{ on: true, forced: true }]);
    // The app starts sessions; only the system role opens and ends them, through the columns that
    // record that alone, and nobody deletes one.
    const { rows: grants } = await c.query<{ grantee: string; privilege: string }>(
      `select grantee, privilege_type as privilege from information_schema.role_table_grants
       where table_name = 'operate_as_sessions' and grantee in ('backcast_app', 'backcast_system')
       order by 1, 2`,
    );
    expect(grants).toEqual([
      { grantee: "backcast_app", privilege: "INSERT" },
      { grantee: "backcast_app", privilege: "SELECT" },
      { grantee: "backcast_system", privilege: "SELECT" },
    ]);
    const { rows: columns } = await c.query<{ column: string }>(
      `select column_name as column from information_schema.column_privileges
       where table_name = 'operate_as_sessions' and grantee = 'backcast_system'
         and privilege_type = 'UPDATE' order by 1`,
    );
    expect(columns.map((r) => r.column)).toEqual([
      "end_notified_at",
      "end_reason",
      "ended_at",
      "redeemed_at",
      "redeemed_ip",
      "redeemed_user_agent",
      "session_token_hash",
    ]);
    await migrateDown(c, before.at(-1) ?? null);
    expect(await publicTables(c)).not.toContain("public.operate_as_sessions");
    await migrateUp(c);
  });

  it("0043 adds drop_expired_partition for the system role, and its down takes it away", async () => {
    const exists = async () =>
      (
        await c.query<{ system: boolean }>(
          `select has_function_privilege('backcast_system', p.oid, 'execute') as system
           from pg_proc p where p.proname = 'drop_expired_partition'`,
        )
      ).rows;
    expect(await exists()).toEqual([{ system: true }]);
    const migration = loadMigrations().find((m) => m.id === "0043_retention");
    if (!migration) throw new Error("0043_retention is missing");
    await c.query(migration.down);
    expect(await exists()).toEqual([]);
    await c.query(migration.up);
    expect(await exists()).toEqual([{ system: true }]);
  });

  it("0045 lets a link name a saved report, and its down removes those links", async () => {
    const migration = loadMigrations().find((m) => m.id === "0045_share_saved_reports");
    if (!migration) throw new Error("0045_share_saved_reports is missing");
    const ws = "00000000-0000-4000-8000-000000000451";
    const brand = "00000000-0000-4000-8000-000000000452";
    const report = "00000000-0000-4000-8000-000000000453";
    const link = (id: string, kind: string, view: string) =>
      c.query(
        `insert into share_links (workspace_id, link_id, brand_id, view_kind, view_id, secret_hash, token_sealed)
         values ($1, $2, $3, $4, $5, repeat('a', 64), 'sealed')`,
        [ws, id, brand, kind, view],
      );
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'w0045')", [ws]);
    await c.query(
      "insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency) values ($1, $2, 'b', 'UTC', 'USD')",
      [ws, brand],
    );
    try {
      await link("aaaaaaaaaaaa0451", "saved_report", report);
      await link("aaaaaaaaaaaa0452", "brand_overview", brand);
      await expect(link("aaaaaaaaaaaa0453", "something_else", report)).rejects.toThrow();
      await c.query(migration.down);
      const { rows } = await c.query<{ id: string }>(
        "select link_id as id from share_links where workspace_id = $1 order by 1",
        [ws],
      );
      expect(rows.map((r) => r.id)).toEqual(["aaaaaaaaaaaa0452"]);
      await expect(link("aaaaaaaaaaaa0454", "saved_report", report)).rejects.toThrow();
      await c.query(migration.up);
      await link("aaaaaaaaaaaa0455", "saved_report", report);
    } finally {
      await c.query("delete from workspaces where id = $1", [ws]);
    }
  });

  it("0049 makes drop_expired_partition refuse CRM deals, and its down lets it ask as before", async () => {
    const migration = loadMigrations().find((m) => m.id === "0049_keep_crm_deals");
    if (!migration) throw new Error("0049_keep_crm_deals is missing");
    // This month's partition: 0043's checks refuse it as too new, 0049's as kept whole first.
    const now = new Date();
    const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-01`;
    await c.query("select ensure_month_partitions('wh.crm_deals'::regclass, $1::date, $1::date)", [
      month,
    ]);
    const partition = `wh.crm_deals_p${month.slice(0, 7).replace("-", "")}`;
    const refusal = () =>
      c.query("select * from drop_expired_partition($1, '2000-01-01')", [partition]).then(
        () => "dropped",
        (e: { message: string }) => e.message,
      );
    await c.query(migration.up);
    expect(await refusal()).toBe(`${partition} is kept whole: retention never drops it`);
    await c.query(migration.down);
    expect(await refusal()).toMatch(/is not entirely before/);
    await c.query(migration.up);
    expect(await refusal()).toMatch(/kept whole/);
    // Still the system role's alone, a security definer with its pinned search_path.
    const { rows } = await c.query<{
      system: boolean;
      app: boolean;
      definer: boolean;
      config: string[];
    }>(
      `select has_function_privilege('backcast_system', p.oid, 'execute') as system,
         has_function_privilege('backcast_app', p.oid, 'execute') as app, p.prosecdef as definer,
         p.proconfig as config
       from pg_proc p where p.proname = 'drop_expired_partition'`,
    );
    expect(rows).toEqual([
      {
        system: true,
        app: false,
        definer: true,
        config: ["search_path=pg_catalog, pg_temp", "DateStyle=ISO, YMD", "lock_timeout=2s"],
      },
    ]);
  });

  it("0035 adds reports, which go with their brand, and its down drops them", async () => {
    const ws = "00000000-0000-4000-8000-000000000351";
    const brand = "00000000-0000-4000-8000-000000000352";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0035')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    const insert = (definition: string, name = "Monthly") =>
      c.query(
        `insert into reports (workspace_id, id, brand_id, name, definition)
         values ($1, gen_random_uuid(), $2, $3, $4::jsonb)`,
        [ws, brand, name, definition],
      );
    await insert('{"version": 1}');
    await expect(insert("[]")).rejects.toThrow(/reports_definition_check/);
    await expect(insert("{}", " padded ")).rejects.toThrow(/reports_name_check/);
    const { rows: policies } = await c.query<{ name: string }>(
      "select policyname as name from own_policies where tablename = 'reports' order by 1",
    );
    expect(policies.map((p) => p.name)).toEqual(["system_all", "workspace_isolation"]);

    const migration = loadMigrations().find((m) => m.id === "0035_reports");
    const versions = loadMigrations().find((m) => m.id === "0044_report_versions");
    const lock = loadMigrations().find((m) => m.id === "0047_report_template_lock");
    const dashboard = loadMigrations().find((m) => m.id === "0056_dashboard");
    const byBackcast = loadMigrations().find((m) => m.id === "0084_source_migration");
    const noOffers = loadMigrations().find((m) => m.id === "0092_drop_blend_offers");
    const noBlends = loadMigrations().find((m) => m.id === "0093_blends_to_custom_metrics");
    if (!migration || !versions || !lock || !dashboard || !byBackcast || !noOffers || !noBlends) {
      throw new Error("0035, 0044, 0047, 0056 or 0084 is missing");
    }
    // 0044's history and 0047's, 0056's and 0084's columns hang off reports, so they come down
    // first and go back up after.
    // 0092 and 0093 dropped tables 0084's down drops, so they come down first and go back up after.
    await c.query(noBlends.down);
    await c.query(noOffers.down);
    await c.query(byBackcast.down);
    // 0123's policies read the published version; its own down takes them away before these run.
    await c.query("drop policy client_scope on reports");
    await c.query("drop policy client_scope on report_versions");
    await c.query(dashboard.down);
    await c.query(lock.down);
    await c.query(versions.down);
    await c.query(migration.down);
    expect(await publicTables(c)).not.toContain("public.reports");
    await c.query(migration.up);
    await c.query(versions.up);
    await c.query(lock.up);
    await c.query(dashboard.up);
    await c.query(byBackcast.up);
    await c.query(noOffers.up);
    await c.query(noBlends.up);
    await insert('{"version": 1}');
    await c.query("delete from brands where id = $1", [brand]);
    const { rows } = await c.query("select 1 from reports where workspace_id = $1", [ws]);
    expect(rows).toEqual([]);
    await c.query("delete from workspaces where id = $1", [ws]);
  });

  it("0044 publishes every report as version 1, and its down keeps only what was published", async () => {
    const ws = "00000000-0000-4000-8000-000000000441";
    const brand = "00000000-0000-4000-8000-000000000442";
    const report = "00000000-0000-4000-8000-000000000443";
    const migration = loadMigrations().find((m) => m.id === "0044_report_versions");
    const lock = loadMigrations().find((m) => m.id === "0047_report_template_lock");
    const byBackcast = loadMigrations().find((m) => m.id === "0084_source_migration");
    const noOffers = loadMigrations().find((m) => m.id === "0092_drop_blend_offers");
    const noBlends = loadMigrations().find((m) => m.id === "0093_blends_to_custom_metrics");
    if (!migration || !lock || !byBackcast || !noOffers || !noBlends) {
      throw new Error("0044, 0047, 0084, 0092 or 0093 is missing");
    }
    // 0047 and 0084 add columns to report_versions, so they come down first and go back up after.
    // 0092 and 0093 dropped tables 0084's down drops, so they come down first and go back up after.
    await c.query(noBlends.down);
    await c.query(noOffers.down);
    await c.query(byBackcast.down);
    await c.query(lock.down);
    await c.query(migration.down);
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0044')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    await c.query(
      `insert into reports (workspace_id, id, brand_id, name, definition)
       values ($1, $2, $3, 'Monthly', '{"version": 1}'::jsonb)`,
      [ws, report, brand],
    );

    await c.query(migration.up);
    await c.query(lock.up);
    const { rows: published } = await c.query(
      `select r.published_version, v.version, v.name, v.definition
       from reports r join report_versions v on v.report_id = r.id where r.id = $1`,
      [report],
    );
    expect(published).toEqual([
      { published_version: 1, version: 1, name: "Monthly", definition: { version: 1 } },
    ]);
    const { rows: policies } = await c.query<{ name: string }>(
      "select policyname as name from own_policies where tablename = 'report_versions' order by 1",
    );
    expect(policies.map((p) => p.name)).toEqual(["system_all", "workspace_isolation"]);

    // A report made after 0044 and never published goes on the way down: readers never saw it.
    await c.query(
      `insert into reports (workspace_id, id, brand_id, name, definition)
       values ($1, gen_random_uuid(), $2, 'Never published', '{"version": 1}'::jsonb)`,
      [ws, brand],
    );
    // A draft that was never published is dropped on the way down; readers keep version 1.
    await c.query(
      `update reports set name = 'Draft', definition = '{"version": 1, "draft": true}' where id = $1`,
      [report],
    );
    await c.query(lock.down);
    await c.query(migration.down);
    expect(await publicTables(c)).not.toContain("public.report_versions");
    const { rows: after } = await c.query("select name, definition from reports where id = $1", [
      report,
    ]);
    expect(after).toEqual([{ name: "Monthly", definition: { version: 1 } }]);
    const { rows: left } = await c.query("select name from reports where workspace_id = $1", [ws]);
    expect(left).toEqual([{ name: "Monthly" }]);
    await c.query(migration.up);
    await c.query(lock.up);
    await c.query(byBackcast.up);
    await c.query(noOffers.up);
    await c.query(noBlends.up);
    await c.query("delete from workspaces where id = $1", [ws]);
  });

  it("0046 keeps a workspace's templates behind RLS, and its down drops them", async () => {
    const ws = "00000000-0000-4000-8000-000000000461";
    const migration = loadMigrations().find((m) => m.id === "0046_report_templates");
    if (!migration) throw new Error("0046_report_templates is missing");
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0046')", [ws]);
    const add = (kind: string, name: string) =>
      c.query(
        `insert into report_templates (workspace_id, id, kind, name, definition)
         values ($1, gen_random_uuid(), $2, $3, '{"version": 1}'::jsonb)`,
        [ws, kind, name],
      );
    await add("tab", "Paid media");
    await expect(add("page", "Not a kind")).rejects.toThrow(/check/);
    await expect(add("tab", " Untrimmed")).rejects.toThrow(/check/);
    const { rows: policies } = await c.query<{ name: string }>(
      "select policyname as name from own_policies where tablename = 'report_templates' order by 1",
    );
    expect(policies.map((p) => p.name)).toEqual(["system_all", "workspace_isolation"]);

    await c.query(migration.down);
    expect(await publicTables(c)).not.toContain("public.report_templates");
    await c.query(migration.up);
    await add("report", "Quarterly");
    await c.query("delete from workspaces where id = $1", [ws]);
    const { rows } = await c.query("select 1 from report_templates where workspace_id = $1", [ws]);
    expect(rows).toEqual([]);
  });

  it("0047 records a report's host template all or none, and its down drops the columns", async () => {
    const ws = "00000000-0000-4000-8000-000000000471";
    const brand = "00000000-0000-4000-8000-000000000472";
    const migration = loadMigrations().find((m) => m.id === "0047_report_template_lock");
    if (!migration) throw new Error("0047_report_template_lock is missing");
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0047')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    const add = (template: string) =>
      c.query(
        `insert into reports (workspace_id, id, brand_id, name, definition${template ? ", " + template.split("=")[0] : ""})
         values ($1, gen_random_uuid(), $2, 'r', '{"version": 1}'::jsonb${template ? ", " + template.split("=")[1] : ""})`,
        [ws, brand],
      );
    await add("");
    await add(
      "template_source, template_id, template_version, locked_definition='host', 'monthly', 2, '{}'::jsonb",
    );
    await add("template_source, template_id, template_version='host', 'monthly', 2");
    await expect(add("template_source, template_id='host', 'monthly'")).rejects.toThrow(
      /reports_template_all_or_none/,
    );
    await expect(add("locked_definition='{}'::jsonb")).rejects.toThrow(
      /reports_locked_from_template/,
    );
    await expect(
      add("template_key, template_source, template_id, template_version='monthly', 'host', 'm', 1"),
    ).rejects.toThrow(/reports_starter_or_template/);
    await expect(
      add("template_source, template_id, template_version='host', 'Not An Id', 1"),
    ).rejects.toThrow(/check/);
    const {
      rows: [report],
    } = await c.query<{ id: string }>("select id from reports where workspace_id = $1 limit 1", [
      ws,
    ]);
    const entry = (columns: string) =>
      c.query(
        `insert into report_versions (workspace_id, id, report_id, name, definition${columns ? ", " + columns.split("=")[0] : ""})
         values ($1, gen_random_uuid(), $2, 'r', '{}'::jsonb${columns ? ", " + columns.split("=")[1] : ""})`,
        [ws, report?.id],
      );
    await entry("template_version, proposed_version=3, 3");
    await entry("template_version=3");
    await expect(entry("proposed_version=3")).rejects.toThrow(
      /report_versions_proposed_from_template/,
    );

    await c.query(migration.down);
    const columns = async (table: string) =>
      (
        await c.query<{ name: string }>(
          "select column_name as name from information_schema.columns where table_name = $1",
          [table],
        )
      ).rows.map((r) => r.name);
    expect(await columns("reports")).not.toContain("locked_definition");
    expect(await columns("report_versions")).not.toContain("proposed_version");
    await c.query(migration.up);
    expect(await columns("reports")).toContain("template_source");
    await c.query("delete from workspaces where id = $1", [ws]);
  });

  it("0048 adds rate limits for the system role only, and its down drops them", async () => {
    const migration = loadMigrations().find((m) => m.id === "0048_rate_limits");
    if (!migration) throw new Error("0048_rate_limits is missing");
    const add = (key: string, start: string, end: string) =>
      c.query(
        "insert into rate_limits (key, window_start, expires_at, count) values ($1, $2, $3, 1)",
        [key, start, end],
      );
    await add("auth:client:abc", "2026-12-01T00:00:00Z", "2026-12-01T00:15:00Z");
    await expect(add("bad", "2026-12-01T00:15:00Z", "2026-12-01T00:00:00Z")).rejects.toThrow(
      /check/,
    );
    const { rows: policies } = await c.query<{ name: string }>(
      "select polname as name from pg_policy where polrelid = 'rate_limits'::regclass order by 1",
    );
    expect(policies.map((p) => p.name)).toEqual(["system_all"]);
    const { rows: grants } = await c.query<{ app: boolean; system: boolean }>(
      `select has_table_privilege('backcast_app', 'rate_limits', 'select') as app,
              has_table_privilege('backcast_system', 'rate_limits', 'insert') as system`,
    );
    expect(grants).toEqual([{ app: false, system: true }]);

    await c.query(migration.down);
    expect(await publicTables(c)).not.toContain("public.rate_limits");
    await c.query(migration.up);
    await add("auth:client:abc", "2026-12-01T00:00:00Z", "2026-12-01T00:15:00Z");
    await c.query("delete from rate_limits");
  });

  it("0058 keeps one release check for the system role only, and its down drops it", async () => {
    const migration = loadMigrations().find((m) => m.id === "0058_release_check");
    if (!migration) throw new Error("0058_release_check is missing");
    const add = (id: number, version: string) =>
      c.query("insert into release_check (id, checked_at, latest_version) values ($1, now(), $2)", [
        id,
        version,
      ]);
    await add(1, "0.12.0");
    await expect(add(2, "0.12.0")).rejects.toThrow(/check/);
    await expect(add(1, "0.13.0")).rejects.toThrow(/duplicate key/);
    const { rows: policies } = await c.query<{ name: string }>(
      "select polname as name from pg_policy where polrelid = 'release_check'::regclass",
    );
    expect(policies.map((p) => p.name)).toEqual(["system_all"]);
    const { rows: grants } = await c.query<{ app: boolean; system: boolean }>(
      `select has_table_privilege('backcast_app', 'release_check', 'select') as app,
              has_table_privilege('backcast_system', 'release_check', 'update') as system`,
    );
    expect(grants).toEqual([{ app: false, system: true }]);

    await c.query(migration.down);
    expect(await publicTables(c)).not.toContain("public.release_check");
    await c.query(migration.up);
    await add(1, "0.12.0");
    await c.query("delete from release_check");
  });

  it("0118 keeps one setup code hash for the system role only, and its down drops it", async () => {
    const migration = loadMigrations().find((m) => m.id === "0118_setup_code");
    if (!migration) throw new Error("0118_setup_code is missing");
    const hash = "a".repeat(64);
    const add = (id: number, codeHash: string) =>
      c.query("insert into setup_code (id, code_hash) values ($1, $2)", [id, codeHash]);
    await add(1, hash);
    await expect(add(2, hash)).rejects.toThrow(/check/);
    await expect(add(1, hash)).rejects.toThrow(/duplicate key/);
    await c.query("delete from setup_code");
    // Only a SHA-256 in hex: never the code itself.
    await expect(add(1, "7K3QX-M2D9P-0A1BC-DEFGH-JKMNP")).rejects.toThrow(/check/);
    const { rows: policies } = await c.query<{ name: string }>(
      "select polname as name from pg_policy where polrelid = 'setup_code'::regclass",
    );
    expect(policies.map((p) => p.name)).toEqual(["system_all"]);
    const { rows: grants } = await c.query<{ app: boolean; system: boolean }>(
      `select has_table_privilege('backcast_app', 'setup_code', 'select') as app,
              has_table_privilege('backcast_system', 'setup_code', 'delete') as system`,
    );
    expect(grants).toEqual([{ app: false, system: true }]);

    await c.query(migration.down);
    expect(await publicTables(c)).not.toContain("public.setup_code");
    await c.query(migration.up);
    await add(1, hash);
    await c.query("delete from setup_code");
  });

  it("0130 keeps held sign-ins by hash, for the system role only, and its down drops them", async () => {
    const migration = loadMigrations().find((m) => m.id === "0130_held_sign_ins");
    if (!migration) throw new Error("0130_held_sign_ins is missing");
    const add = (over: Record<string, unknown> = {}) => {
      const row = {
        token_hash: "a".repeat(64),
        provider_id: "google",
        account_id: "g-1",
        email: "ada@example.com",
        provider_vouched: true,
        proven: true,
        return_path: "/",
        ...over,
      };
      const keys = Object.keys(row);
      return c.query(
        `insert into held_sign_ins (${keys.join(", ")}) values (${keys.map((_, i) => `$${i + 1}`).join(", ")})`,
        Object.values(row),
      );
    };
    await add();
    await c.query("delete from held_sign_ins");
    for (const wrong of [
      { token_hash: "the-token-itself" },
      { link_hash: "the-token-itself" },
      { provider_id: "credential" },
      { email: "Ada@example.com" },
      { wrong_passwords: 6 },
      { proven: false },
      { expires_at: new Date(Date.now() + 60 * 60_000) },
    ]) {
      await expect(add(wrong), JSON.stringify(wrong)).rejects.toThrow(/check/);
    }
    const { rows: policies } = await c.query<{ name: string }>(
      "select polname as name from pg_policy where polrelid = 'held_sign_ins'::regclass",
    );
    expect(policies.map((p) => p.name)).toEqual(["system_all"]);
    const { rows: grants } = await c.query<{ app: boolean; whose: boolean; tries: boolean }>(
      `select has_table_privilege('backcast_app', 'held_sign_ins', 'select') as app,
              has_column_privilege('backcast_system', 'held_sign_ins', 'account_id', 'update') as whose,
              has_column_privilege('backcast_system', 'held_sign_ins', 'wrong_passwords', 'update') as tries`,
    );
    expect(grants).toEqual([{ app: false, whose: false, tries: true }]);

    await c.query(migration.down);
    expect(await publicTables(c)).not.toContain("public.held_sign_ins");
    await c.query(migration.up);
    expect(await publicTables(c)).toContain("public.held_sign_ins");
  });

  it("0131 keeps password links by hash, for the system role only, and its down drops them", async () => {
    const migration = loadMigrations().find((m) => m.id === "0131_password_resets");
    if (!migration) throw new Error("0131_password_resets is missing");
    const user = randomUUID();
    await c.query("insert into users (id, email) values ($1, 'm0131@example.com')", [user]);
    const add = (hash: string, minutes = 30) =>
      c.query(
        `insert into password_resets (token_hash, user_id, mailed, expires_at)
         values ($1, $2, true, now() + make_interval(mins => $3))`,
        [hash, user, minutes],
      );
    await add("a".repeat(64));
    await expect(add("the-token-itself")).rejects.toThrow(/check/);
    await expect(add("b".repeat(64), 31)).rejects.toThrow(/check/);
    // Nothing can make one last longer or belong to someone else.
    const { rows: grants } = await c.query<{ app: boolean; add: boolean; change: boolean }>(
      `select has_table_privilege('backcast_app', 'password_resets', 'select') as app,
              has_table_privilege('backcast_system', 'password_resets', 'insert') as add,
              has_table_privilege('backcast_system', 'password_resets', 'update') as change`,
    );
    expect(grants).toEqual([{ app: false, add: true, change: false }]);
    const { rows: columns } = await c.query<{ name: string }>(
      `select attname as name from pg_attribute where attrelid = 'password_resets'::regclass
         and attnum > 0 and has_column_privilege('backcast_system', attrelid, attnum, 'update')`,
    );
    expect(columns).toEqual([{ name: "ended_at" }]);
    const { rows: policies } = await c.query<{ name: string }>(
      "select polname as name from pg_policy where polrelid = 'password_resets'::regclass",
    );
    expect(policies.map((p) => p.name)).toEqual(["system_all"]);
    await c.query("delete from users where id = $1", [user]);
    expect((await c.query("select 1 from password_resets")).rowCount).toBe(0);

    await c.query(migration.down);
    expect(await publicTables(c)).not.toContain("public.password_resets");
    await c.query(migration.up);
    expect(await publicTables(c)).toContain("public.password_resets");
  });

  it("0122 holds members to brands, and its down removes them rather than widening them", async () => {
    const migration = loadMigrations().find((m) => m.id === "0122_brand_scopes");
    if (!migration) throw new Error("0122_brand_scopes is missing");
    // 0123 builds on it, so it goes first and comes back last.
    const clients = loadMigrations().find((m) => m.id === "0123_client_role");
    if (!clients) throw new Error("0123_client_role is missing");
    await c.query(clients.down);
    const [ws, brand, owner, scoped, admin] = Array.from({ length: 5 }, () => randomUUID());
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0122')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    const join = async (user: string | undefined, role: string, all: boolean) => {
      await c.query("insert into users (id, email) values ($1, $2) on conflict do nothing", [
        user,
        `${user}@example.com`,
      ]);
      await c.query(
        "insert into memberships (workspace_id, user_id, role, all_brands) values ($1, $2, $3, $4)",
        [ws, user, role, all],
      );
    };
    await join(owner, "owner", true);
    await join(scoped, "member", false);
    // Owners and admins always have every brand, by membership and by invitation.
    await expect(join(admin, "admin", false)).rejects.toThrow(/memberships_scope_check/);
    await expect(
      c.query("update memberships set role = 'admin' where user_id = $1", [scoped]),
    ).rejects.toThrow(/memberships_scope_check/);
    const invite = (role: string, all: boolean) =>
      c.query(
        `insert into invitations (workspace_id, id, email, role, token_hash, expires_at, all_brands)
         values ($1, gen_random_uuid(), $2, $3, $4, now() + interval '1 day', $5)`,
        [ws, `${role}@example.com`, role, role === "admin" ? "a".repeat(64) : "b".repeat(64), all],
      );
    await expect(invite("admin", false)).rejects.toThrow(/invitations_scope_check/);
    await invite("admin", true);
    await invite("member", false);
    await c.query(
      "insert into membership_brands (workspace_id, user_id, brand_id) values ($1, $2, $3)",
      [ws, scoped, brand],
    );
    // The last brand gone leaves an empty list, still not every brand.
    await c.query("delete from brands where id = $1", [brand]);
    const members = async () =>
      (
        await c.query<{ user_id: string }>(
          "select user_id from memberships where workspace_id = $1",
          [ws],
        )
      ).rows.map((r) => r.user_id);
    expect((await c.query("select 1 from membership_brands")).rows).toEqual([]);
    expect(await members()).toHaveLength(2);

    await c.query(migration.down);
    expect(await members()).toEqual([owner]);
    expect((await c.query("select role from invitations")).rows).toEqual([{ role: "admin" }]);
    const left = await c.query(
      "select 1 from pg_policies where policyname like 'brand_scope%' limit 1",
    );
    expect(left.rows).toEqual([]);
    await c.query(migration.up);
    await c.query("delete from workspaces where id = $1", [ws]);
    await c.query("delete from users where id = any($1)", [[owner, scoped, admin]]);
    await c.query(clients.up);
  });

  it("0123 adds the client role, always held to brands, and its down removes clients", async () => {
    const migration = loadMigrations().find((m) => m.id === "0123_client_role");
    if (!migration) throw new Error("0123_client_role is missing");
    const [ws, owner, client] = Array.from({ length: 3 }, () => randomUUID());
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0123')", [ws]);
    const join = async (user: string | undefined, role: string, all: boolean) => {
      await c.query("insert into users (id, email) values ($1, $2) on conflict do nothing", [
        user,
        `${user}@example.com`,
      ]);
      await c.query(
        "insert into memberships (workspace_id, user_id, role, all_brands) values ($1, $2, $3, $4)",
        [ws, user, role, all],
      );
    };
    await join(owner, "owner", true);
    await expect(join(client, "client", true)).rejects.toThrow(/memberships_scope_check/);
    await join(client, "client", false);
    for (const role of ["owner", "admin"]) {
      await expect(
        c.query("update memberships set role = $1 where user_id = $2", [role, client]),
      ).rejects.toThrow(/memberships_scope_check/);
    }
    const invite = (all: boolean) =>
      c.query(
        `insert into invitations (workspace_id, id, email, role, token_hash, expires_at, all_brands)
         values ($1, gen_random_uuid(), 'c@example.com', 'client', $2, now() + interval '1 day', $3)`,
        [ws, "c".repeat(64), all],
      );
    await expect(invite(true)).rejects.toThrow(/invitations_scope_check/);
    await invite(false);

    await c.query(migration.down);
    const { rows } = await c.query("select user_id from memberships where workspace_id = $1", [ws]);
    expect(rows).toEqual([{ user_id: owner }]);
    expect((await c.query("select 1 from invitations")).rows).toEqual([]);
    await expect(join(client, "client", false)).rejects.toThrow(/memberships_role_check/);
    const left = await c.query("select 1 from pg_policies where policyname like 'client_scope%'");
    expect(left.rows).toEqual([]);
    await c.query(migration.up);
    await c.query("delete from workspaces where id = $1", [ws]);
    await c.query("delete from users where id = any($1)", [[owner, client]]);
  });

  // Before 0037's test, whose down and up put back 0037's own list of kinds.
  it("0069 drops Google Ads developer tokens and needs a client ID, and its down allows them again", async () => {
    const ws = "00000000-0000-4000-8000-000000000069";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0069')", [ws]);
    const migration = loadMigrations().find((m) => m.id === "0069_drop_developer_tokens");
    if (!migration) throw new Error("0069_drop_developer_tokens is missing");
    const add = (kind: string, clientId: string | null) =>
      c.query(
        `insert into platform_apps (workspace_id, id, kind, label, client_id, sealed)
         values ($1, gen_random_uuid(), $2, 'app', $3, 'tv1.1.sealed')`,
        [ws, kind, clientId],
      );
    const rows = async () =>
      (
        await c.query<{ kind: string; client_id: string | null; sealed: string }>(
          "select kind, client_id, sealed from platform_apps where workspace_id = $1 order by kind",
          [ws],
        )
      ).rows;
    const nullable = async () =>
      (
        await c.query<{ is_nullable: string }>(
          `select is_nullable from information_schema.columns
           where table_schema = 'public' and table_name = 'platform_apps' and column_name = 'client_id'`,
        )
      ).rows[0]?.is_nullable;

    // As an install before it: a retired developer token beside a Google client.
    await c.query(migration.down);
    expect(await nullable()).toBe("YES");
    await add("google-ads", null);
    await add("google", "google-client-1");
    // Down keeps 0022's rule: a token has no client ID, and an app always has one.
    await expect(add("google-ads", "x")).rejects.toThrow(/platform_apps_client_id_kind/);
    await expect(add("meta", null)).rejects.toThrow(/platform_apps_client_id_kind/);

    await c.query(migration.up);
    // The token goes, sealed secret and all; the Google client stays.
    expect(await rows()).toEqual([
      { kind: "google", client_id: "google-client-1", sealed: "tv1.1.sealed" },
    ]);
    expect(await nullable()).toBe("NO");
    await expect(add("google-ads", null)).rejects.toThrow(/null value in column "client_id"/);
    await expect(add("google-ads", "x")).rejects.toThrow(/platform_apps_kind_check/);
    await expect(add("meta", null)).rejects.toThrow(/null value in column "client_id"/);
    // 0042's HubSpot apps stay allowed.
    await add("hubspot", "hubspot-client-1");

    // Down restores the column as nullable and takes tokens again; the dropped ones don't return.
    await c.query(migration.down);
    expect(await nullable()).toBe("YES");
    expect((await rows()).map((r) => r.kind)).toEqual(["google", "hubspot"]);
    await add("google-ads", null);
    await c.query(migration.up);
    expect((await rows()).map((r) => r.kind)).toEqual(["google", "hubspot"]);
    await c.query("delete from workspaces where id = $1", [ws]);
  });

  it("0054 takes Klaviyo apps, and its down removes them", async () => {
    const ws = "00000000-0000-4000-8000-000000000054";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0054')", [ws]);
    const add = (kind: string, clientId: string) =>
      c.query(
        `insert into platform_apps (workspace_id, id, kind, label, client_id, sealed)
         values ($1, gen_random_uuid(), $2, 'app', $3, 'tv1.1.sealed')`,
        [ws, kind, clientId],
      );
    await add("klaviyo", "klaviyo-client-1");
    await add("linkedin", "86client");
    // 0042's HubSpot apps stay allowed both ways.
    await add("hubspot", "hubspot-client-1");
    const migration = loadMigrations().find((m) => m.id === "0054_klaviyo_apps");
    if (!migration) throw new Error("0054_klaviyo_apps is missing");
    await c.query(migration.down);
    const kinds = async () =>
      (
        await c.query<{ kind: string }>(
          "select kind from platform_apps where workspace_id = $1 order by kind",
          [ws],
        )
      ).rows.map((r) => r.kind);
    expect(await kinds()).toEqual(["hubspot", "linkedin"]);
    await expect(add("klaviyo", "klaviyo-client-2")).rejects.toThrow(/platform_apps_kind_check/);
    await c.query(migration.up);
    await add("klaviyo", "klaviyo-client-2");
    expect(await kinds()).toEqual(["hubspot", "klaviyo", "linkedin"]);
    await c.query("delete from workspaces where id = $1", [ws]);
  });

  it("0095 takes Pinterest apps, and its down removes them", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0095");
    await migrateDown(c, before.at(-1) ?? null);
    const ws = "00000000-0000-4000-8000-000000000095";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0095')", [ws]);
    const add = (kind: string, clientId: string) =>
      c.query(
        `insert into platform_apps (workspace_id, id, kind, label, client_id, sealed)
         values ($1, gen_random_uuid(), $2, 'app', $3, 'tv1.1.sealed')`,
        [ws, kind, clientId],
      );
    const kinds = async () =>
      (
        await c.query<{ kind: string }>(
          "select kind from platform_apps where workspace_id = $1 order by kind",
          [ws],
        )
      ).rows.map((r) => r.kind);
    await expect(add("pinterest", "1500000")).rejects.toThrow(/platform_apps_kind_check/);
    await add("klaviyo", "klaviyo-client-1");

    expect(await migrateUp(c)).toContain("0095_pinterest_apps");
    await add("pinterest", "1500001");
    expect(await kinds()).toEqual(["klaviyo", "pinterest"]);

    await migrateDown(c, before.at(-1) ?? null);
    // The Pinterest app goes; every other kind stays.
    expect(await kinds()).toEqual(["klaviyo"]);
    await expect(add("pinterest", "1500002")).rejects.toThrow(/platform_apps_kind_check/);
    await c.query("delete from workspaces where id = $1", [ws]);
    await migrateUp(c);
  });

  it("0100 takes AdRoll apps, and its down removes them", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0100");
    await migrateDown(c, before.at(-1) ?? null);
    const ws = "00000000-0000-4000-8000-000000000100";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0100')", [ws]);
    const add = (kind: string, clientId: string) =>
      c.query(
        `insert into platform_apps (workspace_id, id, kind, label, client_id, sealed)
         values ($1, gen_random_uuid(), $2, 'app', $3, 'tv1.1.sealed')`,
        [ws, kind, clientId],
      );
    const kinds = async () =>
      (
        await c.query<{ kind: string }>(
          "select kind from platform_apps where workspace_id = $1 order by kind",
          [ws],
        )
      ).rows.map((r) => r.kind);
    await expect(add("adroll", "adroll-client-0")).rejects.toThrow(/platform_apps_kind_check/);
    await add("criteo", "criteo-client-1");

    expect(await migrateUp(c)).toContain("0100_adroll_apps");
    await add("adroll", "adroll-client-1");
    expect(await kinds()).toEqual(["adroll", "criteo"]);

    await migrateDown(c, before.at(-1) ?? null);
    // The AdRoll app goes; every other kind stays.
    expect(await kinds()).toEqual(["criteo"]);
    await expect(add("adroll", "adroll-client-2")).rejects.toThrow(/platform_apps_kind_check/);
    await c.query("delete from workspaces where id = $1", [ws]);
    await migrateUp(c);
  });

  it("0099 takes Criteo apps, and its down removes them", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0099");
    await migrateDown(c, before.at(-1) ?? null);
    const ws = "00000000-0000-4000-8000-000000000099";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0099')", [ws]);
    const add = (kind: string, clientId: string) =>
      c.query(
        `insert into platform_apps (workspace_id, id, kind, label, client_id, sealed)
         values ($1, gen_random_uuid(), $2, 'app', $3, 'tv1.1.sealed')`,
        [ws, kind, clientId],
      );
    const kinds = async () =>
      (
        await c.query<{ kind: string }>(
          "select kind from platform_apps where workspace_id = $1 order by kind",
          [ws],
        )
      ).rows.map((r) => r.kind);
    await expect(add("criteo", "criteo-client-0")).rejects.toThrow(/platform_apps_kind_check/);
    await add("reddit", "reddit-client-1");

    expect(await migrateUp(c)).toContain("0099_criteo_apps");
    await add("criteo", "criteo-client-1");
    expect(await kinds()).toEqual(["criteo", "reddit"]);

    await migrateDown(c, before.at(-1) ?? null);
    // The Criteo app goes; every other kind stays.
    expect(await kinds()).toEqual(["reddit"]);
    await expect(add("criteo", "criteo-client-2")).rejects.toThrow(/platform_apps_kind_check/);
    await c.query("delete from workspaces where id = $1", [ws]);
    await migrateUp(c);
  });

  it("0101 lets an email's conversions be unknown, all three or none, and its down drops those rows", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0101");
    await migrateDown(c, before.at(-1) ?? null);
    const ws = "00000000-0000-4000-8000-000000000101";
    const brand = "00000000-0000-4000-8000-000000000201";
    const klaviyo = "00000000-0000-4000-8000-000000000301";
    const hubspot = "00000000-0000-4000-8000-000000000401";
    const run = "00000000-0000-4000-8000-000000000501";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0101')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    for (const [provider, id] of [
      ["klaviyo", klaviyo],
      ["hubspot", hubspot],
    ] as const) {
      await c.query(
        `insert into connections (workspace_id, id, brand_id, provider, external_account_id, name)
         values ($1, $2, $3, $4, $5, 'c')`,
        [ws, id, brand, provider, id],
      );
    }
    for (const table of ["wh.email_campaign_daily", "wh.email_flow_daily"]) {
      await c.query(
        `select ensure_month_partitions('${table}'::regclass, '2026-03-01', '2026-03-31')`,
      );
    }
    const insert = (
      table: "campaign" | "flow",
      connection: string,
      id: string,
      conversions: [string | null, number | null, string | null],
    ) =>
      c.query(
        `insert into wh.email_${table}_daily (workspace_id, connection_id, date, ${table}_id,
           send_channel, source_tz, currency, recipients, delivered, bounced, opens, clicks,
           unsubscribes, conversion_metric_id, conversions, conversion_value, run_id)
         values ($1, $2, '2026-03-02', $3, 'email', 'UTC', 'USD', 10, 9, 1, 5, 2, 0, $4, $5, $6, $7)`,
        [ws, connection, id, ...conversions, run],
      );
    const rows = async (table: "campaign" | "flow") =>
      (
        await c.query<{ id: string }>(
          `select ${table}_id as id from wh.email_${table}_daily where workspace_id = $1 order by 1`,
          [ws],
        )
      ).rows.map((r) => r.id);
    for (const table of ["campaign", "flow"] as const) {
      await expect(insert(table, hubspot, "h0", [null, null, null])).rejects.toThrow(/null value/);
      await insert(table, klaviyo, "k1", ["m1", 1, "20.5"]);
    }

    expect(await migrateUp(c)).toContain("0101_email_conversions_nullable");
    for (const table of ["campaign", "flow"] as const) {
      // Unknown conversions: all three null. Known ones: all three set, 0 included.
      await insert(table, hubspot, "h1", [null, null, null]);
      await insert(table, klaviyo, "k2", ["m1", 0, "0"]);
      for (const partial of [
        ["m1", null, null],
        [null, 1, "2"],
        ["m1", 1, null],
      ] as [string | null, number | null, string | null][]) {
        await expect(insert(table, hubspot, "h2", partial)).rejects.toThrow(/conversions_known/);
      }
      expect(await rows(table)).toEqual(["h1", "k1", "k2"]);
    }

    await migrateDown(c, before.at(-1) ?? null);
    for (const table of ["campaign", "flow"] as const) {
      // The rows with unknown conversions go; Klaviyo's stay.
      expect(await rows(table)).toEqual(["k1", "k2"]);
      await expect(insert(table, hubspot, "h3", [null, null, null])).rejects.toThrow(/null value/);
    }
    await c.query("delete from workspaces where id = $1", [ws]);
    await migrateUp(c);
  });

  it("0102 adds live-id listings and their staged ids, gone with their connection, and its down drops them", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0102");
    await migrateDown(c, before.at(-1) ?? null);
    const ws = "00000000-0000-4000-8000-000000000102";
    const brand = "00000000-0000-4000-8000-000000000202";
    const conn = "00000000-0000-4000-8000-000000000302";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0102')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    await c.query(
      `insert into connections (workspace_id, id, brand_id, provider, external_account_id, name)
       values ($1, $2, $3, 'hubspot', '4000001', 'c')`,
      [ws, conn, brand],
    );
    await c.query(
      "insert into sync_state (workspace_id, connection_id, stream) values ($1, $2, 'deals')",
      [ws, conn],
    );
    const relations = async () =>
      (
        await c.query<{ name: string; persistence: string }>(
          `select relname as name, relpersistence as persistence from pg_class c
           join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'raw' and relname in ('live_id_listings', 'live_ids') order by 1`,
        )
      ).rows;
    expect(await relations()).toEqual([]);

    expect(await migrateUp(c)).toContain("0102_live_ids");
    // The staged ids are scratch: unlogged.
    expect(await relations()).toEqual([
      { name: "live_id_listings", persistence: "p" },
      { name: "live_ids", persistence: "u" },
    ]);
    const {
      rows: [listing],
    } = await c.query<{ id: string }>(
      `insert into raw.live_id_listings (workspace_id, connection_id, stream)
       values ($1, $2, 'deals') returning id`,
      [ws, conn],
    );
    const stage = (id: string) =>
      c.query(
        `insert into raw.live_ids (workspace_id, listing_id, id) values ($1, $2, $3)
         on conflict do nothing`,
        [ws, listing?.id, id],
      );
    await stage("601");
    await stage("601");
    await stage("602");
    await expect(stage("")).rejects.toThrow(/check/);
    const staged = async () =>
      Number((await c.query("select count(*) from raw.live_ids")).rows[0].count);
    expect(await staged()).toBe(2);
    // Only a held listing can be released.
    await expect(
      c.query("update raw.live_id_listings set released_at = now() where id = $1", [listing?.id]),
    ).rejects.toThrow(/live_id_listings_release/);
    await c.query(
      `update sync_state set live_ids_at = now(), live_ids_tried_at = now(),
         live_ids_held = 'held' where connection_id = $1`,
      [conn],
    );
    // Removing the connection removes its listings and their staged ids.
    await c.query("delete from connections where id = $1", [conn]);
    expect(await staged()).toBe(0);
    expect(Number((await c.query("select count(*) from raw.live_id_listings")).rows[0].count)).toBe(
      0,
    );

    await migrateDown(c, before.at(-1) ?? null);
    expect(await relations()).toEqual([]);
    const { rows: columns } = await c.query(
      `select column_name from information_schema.columns
       where table_name = 'sync_state' and column_name like 'live_ids%'`,
    );
    expect(columns).toEqual([]);
    await c.query("delete from workspaces where id = $1", [ws]);
    await migrateUp(c);
  });

  it("0103 adds plugin_emails, gone with its workspace, and its down drops it", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0103");
    await migrateDown(c, before.at(-1) ?? null);
    const exists = async () =>
      (await c.query("select to_regclass('public.plugin_emails') as t")).rows[0]?.t !== null;
    expect(await exists()).toBe(false);
    expect(await migrateUp(c)).toContain("0103_plugin_emails");
    const ws = "00000000-0000-4000-8000-000000000103";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0103')", [ws]);
    const insert = (kind: string, result = "sent") =>
      c.query(
        `insert into plugin_emails (workspace_id, plugin, kind, audience, result)
         values ($1, 'p', $2, 'owners', $3)`,
        [ws, kind, result],
      );
    await insert("trial-ending");
    await expect(insert("Bad Kind")).rejects.toThrow(/check/);
    await expect(insert("ok", "maybe")).rejects.toThrow(/check/);
    await c.query("delete from workspaces where id = $1", [ws]);
    expect((await c.query("select count(*)::int as n from plugin_emails")).rows[0]?.n).toBe(0);
    await migrateDown(c, before.at(-1) ?? null);
    expect(await exists()).toBe(false);
    await migrateUp(c);
  });

  it("0104 lets ad clicks be unknown on every ad table, and its down refuses while any are", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0104");
    await migrateUp(c);
    await migrateDown(c, before.at(-1) ?? null);
    const tables = [
      "ad_campaign_daily",
      "ad_group_daily",
      "ad_daily",
      "ad_device_daily",
      "ad_keyword_daily",
      "ad_search_term_daily",
    ];
    const nullable = async () =>
      (
        await c.query<{ name: string; required: boolean }>(
          `select t.relname as name, a.attnotnull as required
           from pg_attribute a
           join pg_class t on t.oid = a.attrelid
           join pg_namespace n on n.oid = t.relnamespace
           where n.nspname = 'wh' and a.attname = 'clicks' and t.relname = any($1::text[])
           order by t.relname`,
          [tables],
        )
      ).rows.map((r) => `${r.name}:${r.required ? "NO" : "YES"}`);
    expect(await nullable()).toEqual([...tables].sort().map((t) => `${t}:NO`));
    const ws = "00000000-0000-4000-8000-000000000104";
    const brand = "00000000-0000-4000-8000-000000000204";
    const conn = "00000000-0000-4000-8000-000000000304";
    const run = "00000000-0000-4000-8000-000000000504";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0104')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    await c.query(
      `insert into connections (workspace_id, id, brand_id, provider, external_account_id, name)
       values ($1, $2, $3, 'google-ads', 'a', 'c')`,
      [ws, conn, brand],
    );
    for (const table of ["wh.ad_campaign_daily", "wh.ad_group_daily"]) {
      await c.query(
        `select ensure_month_partitions('${table}'::regclass, '2026-03-01', '2026-03-31')`,
      );
    }
    const campaign = (id: string, clicks: number | null) =>
      c.query(
        `insert into wh.ad_campaign_daily (workspace_id, connection_id, date, campaign_id, source_tz,
           currency, impressions, clicks, spend, run_id)
         values ($1, $2, '2026-03-02', $3, 'UTC', 'USD', 100, $4, 5, $5)`,
        [ws, conn, id, clicks, run],
      );
    const group = (id: string, clicks: number | null) =>
      c.query(
        `insert into wh.ad_group_daily (workspace_id, connection_id, date, campaign_id, ad_group_id,
           source_tz, currency, impressions, clicks, spend, run_id)
         values ($1, $2, '2026-03-02', 'c1', $3, 'UTC', 'USD', 100, $4, 5, $5)`,
        [ws, conn, id, clicks, run],
      );
    const clicks = async () =>
      (
        await c.query<{ id: string; clicks: string | null }>(
          `select campaign_id as id, clicks from wh.ad_campaign_daily where workspace_id = $1
           order by 1`,
          [ws],
        )
      ).rows;
    await campaign("c1", 7);
    await campaign("c0", 0);
    await expect(campaign("tv", null)).rejects.toThrow(/null value/);

    expect(await migrateUp(c)).toContain("0104_ad_clicks_nullable");
    expect(await nullable()).toEqual([...tables].sort().map((t) => `${t}:YES`));
    // Existing values keep, a reported 0 included; a null lands in a partition and in a re-cut.
    await campaign("tv", null);
    await group("g1", null);
    await expect(campaign("neg", -1)).rejects.toThrow(/clicks_check/);
    expect(await clicks()).toEqual([
      { id: "c0", clicks: "0" },
      { id: "c1", clicks: "7" },
      { id: "tv", clicks: null },
    ]);

    // Down refuses while any row lacks clicks, naming the table, and changes nothing.
    await expect(migrateDown(c, before.at(-1) ?? null)).rejects.toThrow(
      /wh\.ad_campaign_daily has 1 rows with no clicks/,
    );
    expect(await nullable()).toEqual([...tables].sort().map((t) => `${t}:YES`));
    await c.query("delete from wh.ad_campaign_daily where clicks is null");
    await expect(migrateDown(c, before.at(-1) ?? null)).rejects.toThrow(
      /wh\.ad_group_daily has 1 rows with no clicks/,
    );
    await c.query("delete from wh.ad_group_daily where clicks is null");
    // With none left, clicks are required again.
    await migrateDown(c, before.at(-1) ?? null);
    expect(await nullable()).toEqual([...tables].sort().map((t) => `${t}:NO`));
    expect(await clicks()).toEqual([
      { id: "c0", clicks: "0" },
      { id: "c1", clicks: "7" },
    ]);
    await c.query("delete from workspaces where id = $1", [ws]);
    await migrateUp(c);
  });

  it("0105 adds views, saves, a platform's engagements and wh.social_reach, and its down drops them", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0105");
    await migrateUp(c);
    await migrateDown(c, before.at(-1) ?? null);
    const added = async () =>
      (
        await c.query<{ name: string }>(
          `select a.attname as name from pg_attribute a
           join pg_class t on t.oid = a.attrelid
           join pg_namespace n on n.oid = t.relnamespace
           where n.nspname = 'wh' and t.relname = 'social_account_daily' and not a.attisdropped
             and a.attname = any($1::text[])
           order by 1`,
          [["views", "saves", "platform_engagements"]],
        )
      ).rows.map((r) => r.name);
    const reachTable = async () =>
      (await c.query("select to_regclass('wh.social_reach') as t")).rows[0]?.t !== null;
    expect(await added()).toEqual([]);
    expect(await reachTable()).toBe(false);
    const ws = "00000000-0000-4000-8000-000000000105";
    const brand = "00000000-0000-4000-8000-000000000205";
    const conn = "00000000-0000-4000-8000-000000000305";
    const run = "00000000-0000-4000-8000-000000000505";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0105')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    await c.query(
      `insert into connections (workspace_id, id, brand_id, provider, external_account_id, name)
       values ($1, $2, $3, 'youtube', 'a', 'c')`,
      [ws, conn, brand],
    );
    await c.query(
      "select ensure_month_partitions('wh.social_account_daily'::regclass, '2026-03-01', '2026-03-31')",
    );
    // A day already here keeps its values, and the new columns are null on it: no data, not 0.
    await c.query(
      `insert into wh.social_account_daily (workspace_id, connection_id, date, account_id,
         source_tz, video_views, likes, run_id)
       values ($1, $2, '2026-03-02', 'UCa', 'America/Los_Angeles', 10, 2, $3)`,
      [ws, conn, run],
    );

    expect(await migrateUp(c)).toContain("0105_social_views_reach");
    expect(await added()).toEqual(["platform_engagements", "saves", "views"]);
    expect(
      (
        await c.query(
          `select video_views, likes, views, saves, platform_engagements
           from wh.social_account_daily where workspace_id = $1`,
          [ws],
        )
      ).rows,
    ).toEqual([
      { video_views: "10", likes: "2", views: null, saves: null, platform_engagements: null },
    ]);
    await expect(
      c.query(
        `insert into wh.social_account_daily (workspace_id, connection_id, date, account_id,
           source_tz, views, run_id)
         values ($1, $2, '2026-03-03', 'UCa', 'America/Los_Angeles', -1, $3)`,
        [ws, conn, run],
      ),
    ).rejects.toThrow(/views_check/);
    await c.query(
      "select ensure_month_partitions('wh.social_reach'::regclass, '2026-03-01', '2026-03-31')",
    );
    const reach = (period: string, end: string) =>
      c.query(
        `insert into wh.social_reach (workspace_id, connection_id, account_id, period, period_end,
           source_tz, reach, run_id)
         values ($1, $2, 'UCa', $3, $4, 'America/Los_Angeles', 50, $5)`,
        [ws, conn, period, end, run],
      );
    await reach("days_28", "2026-03-02");
    await reach("month", "2026-03-31");
    await expect(reach("month", "2026-03-30")).rejects.toThrow(/check/);
    await expect(reach("year", "2026-03-30")).rejects.toThrow(/check/);
    // Gone with its connection.
    await c.query("delete from connections where id = $1", [conn]);
    expect((await c.query("select count(*)::int as n from wh.social_reach")).rows[0]?.n).toBe(0);

    await migrateDown(c, before.at(-1) ?? null);
    expect(await added()).toEqual([]);
    expect(await reachTable()).toBe(false);
    await c.query("delete from workspaces where id = $1", [ws]);
    await migrateUp(c);
  });

  it("0106 adds the subscription tables with row level security, kept whole, and its down drops them", async () => {
    const tables = [
      "wh.subscription_charges",
      "wh.subscription_products",
      "wh.subscription_snapshot",
      "wh.subscriptions",
    ];
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0106");
    await migrateDown(c, before.at(-1) ?? null);
    expect((await publicTables(c)).filter((t) => tables.includes(t))).toEqual([]);
    expect(await migrateUp(c)).toContain("0106_wh_subscriptions");
    expect((await publicTables(c)).filter((t) => tables.includes(t)).sort()).toEqual(tables);
    for (const table of tables) {
      const { rows } = await c.query<{ policy: string }>(
        "select policyname as policy from own_policies where schemaname = 'wh' and tablename = $1 order by 1",
        [table.slice("wh.".length)],
      );
      expect(rows.map((r) => r.policy)).toEqual(["system_all", "workspace_isolation"]);
      const { rows: rls } = await c.query<{ on: boolean; forced: boolean }>(
        "select relrowsecurity as on, relforcerowsecurity as forced from pg_class where oid = $1::regclass",
        [table],
      );
      expect(rls).toEqual([{ on: true, forced: true }]);
    }
    // This month's partitions: refused as kept whole before any other check, as CRM deals are.
    const now = new Date();
    const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-01`;
    const refusal = (table: string) =>
      c
        .query("select ensure_month_partitions($1::regclass, $2::date, $2::date)", [table, month])
        .then(() =>
          c.query("select * from drop_expired_partition($1, '2000-01-01')", [
            `${table}_p${month.slice(0, 7).replace("-", "")}`,
          ]),
        )
        .then(
          () => "dropped",
          (e: { message: string }) => e.message,
        );
    expect(await refusal("wh.subscriptions")).toMatch(/kept whole/);
    expect(await refusal("wh.crm_deals")).toMatch(/kept whole/);
    expect(await refusal("wh.subscription_charges")).toMatch(/is not entirely before/);
    await migrateDown(c, before.at(-1) ?? null);
    expect((await publicTables(c)).filter((t) => tables.includes(t))).toEqual([]);
    expect(await refusal("wh.crm_deals")).toMatch(/kept whole/);
    await migrateUp(c);
  });

  it("0107 adds wh.social_post_snapshot with row level security, and its down drops it", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0107");
    await migrateUp(c);
    await migrateDown(c, before.at(-1) ?? null);
    const table = async () =>
      (await c.query("select to_regclass('wh.social_post_snapshot') as t")).rows[0]?.t !== null;
    expect(await table()).toBe(false);

    expect(await migrateUp(c)).toContain("0107_social_post_snapshot");
    expect(await table()).toBe(true);
    expect(
      (
        await c.query(
          "select policyname as policy from own_policies where schemaname = 'wh' and tablename = 'social_post_snapshot' order by 1",
        )
      ).rows,
    ).toEqual([{ policy: "system_all" }, { policy: "workspace_isolation" }]);
    expect(
      (
        await c.query(
          "select relrowsecurity as on, relforcerowsecurity as forced, relkind as kind from pg_class where oid = 'wh.social_post_snapshot'::regclass",
        )
      ).rows,
    ).toEqual([{ on: true, forced: true, kind: "p" }]);
    const ws = "00000000-0000-4000-8000-000000000107";
    const brand = "00000000-0000-4000-8000-000000000207";
    const conn = "00000000-0000-4000-8000-000000000307";
    const run = "00000000-0000-4000-8000-000000000507";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0107')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    await c.query(
      `insert into connections (workspace_id, id, brand_id, provider, external_account_id, name)
       values ($1, $2, $3, 'instagram', 'a', 'c')`,
      [ws, conn, brand],
    );
    await c.query(
      "select ensure_month_partitions('wh.social_post_snapshot'::regclass, '2026-03-01', '2026-03-31')",
    );
    const snapshot = (day: string, published: string, age: number) =>
      c.query(
        `insert into wh.social_post_snapshot (workspace_id, connection_id, account_id, post_id,
           snapshot_date, published_date, age_days, source_tz, views, run_id)
         values ($1, $2, '17841', '1790', $3, $4, $5, 'America/Los_Angeles', 10, $6)`,
        [ws, conn, day, published, age, run],
      );
    await snapshot("2026-03-08", "2026-03-01", 7);
    // An age that isn't the days from the publish day to the day read.
    await expect(snapshot("2026-03-09", "2026-03-01", 7)).rejects.toThrow(/check/);
    await c.query("delete from connections where id = $1", [conn]);
    expect(
      (await c.query("select count(*)::int as n from wh.social_post_snapshot")).rows[0]?.n,
    ).toBe(0);

    await migrateDown(c, before.at(-1) ?? null);
    expect(await table()).toBe(false);
    await c.query("delete from workspaces where id = $1", [ws]);
    await migrateUp(c);
  });

  it("0111 adds the review count tables with row level security, and its down drops them", async () => {
    const tables = ["wh.review_daily", "wh.review_product_daily", "wh.review_products"];
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0111");
    await migrateUp(c);
    await migrateDown(c, before.at(-1) ?? null);
    expect((await publicTables(c)).filter((t) => tables.includes(t))).toEqual([]);

    expect(await migrateUp(c)).toContain("0111_wh_reviews");
    expect((await publicTables(c)).filter((t) => tables.includes(t)).sort()).toEqual(tables);
    for (const table of tables) {
      const { rows } = await c.query<{ policy: string }>(
        "select policyname as policy from own_policies where schemaname = 'wh' and tablename = $1 order by 1",
        [table.slice("wh.".length)],
      );
      expect(rows.map((r) => r.policy)).toEqual(["system_all", "workspace_isolation"]);
      const { rows: rls } = await c.query<{ on: boolean; forced: boolean }>(
        "select relrowsecurity as on, relforcerowsecurity as forced from pg_class where oid = $1::regclass",
        [table],
      );
      expect(rls).toEqual([{ on: true, forced: true }]);
    }
    // The day facts are partitioned by month; the product dimension isn't.
    const { rows: kinds } = await c.query<{ t: string; kind: string }>(
      "select relname as t, relkind as kind from pg_class where oid = any($1::regclass[]) order by 1",
      [tables],
    );
    expect(kinds).toEqual([
      { t: "review_daily", kind: "p" },
      { t: "review_product_daily", kind: "p" },
      { t: "review_products", kind: "r" },
    ]);

    await migrateDown(c, before.at(-1) ?? null);
    expect((await publicTables(c)).filter((t) => tables.includes(t))).toEqual([]);
    await migrateUp(c);
  });

  it("0115 lets a subscription be paused, on every partition, and its down drops the paused ones", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0115");
    await migrateUp(c);
    await migrateDown(c, before.at(-1) ?? null);
    const ws = "00000000-0000-4000-8000-000000000115";
    const brand = "00000000-0000-4000-8000-000000000215";
    const conn = "00000000-0000-4000-8000-000000000315";
    const run = "00000000-0000-4000-8000-000000000515";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0115')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    await c.query(
      `insert into connections (workspace_id, id, brand_id, provider, external_account_id, name)
       values ($1, $2, $3, 'skio', '5a1e0000-0000-4000-8000-000000000001', 'c')`,
      [ws, conn, brand],
    );
    await c.query(
      "select ensure_month_partitions('wh.subscriptions'::regclass, '2026-10-01', '2026-11-30')",
    );
    const insert = (id: string, day: string, status: string) =>
      c.query(
        `insert into wh.subscriptions (workspace_id, connection_id, subscription_id, created_at,
           created_report_date, status, product_id, variant_id, interval_unit, interval_frequency,
           is_prepaid, price, quantity, currency, source_tz, report_tz, run_id)
         values ($1, $2, $3, $4::date, $4::date, $5, '2001', '4001', 'month', 1, false, 29.99, 1,
           'USD', 'UTC', 'UTC', $6)`,
        [ws, conn, id, day, status, run],
      );
    // Before 0115, paused is outside the check.
    await expect(insert("310001", "2026-10-02", "paused")).rejects.toThrow(
      /subscriptions_status_check/,
    );
    await insert("310002", "2026-10-03", "active");

    expect(await migrateUp(c)).toContain("0115_subscriptions_paused");
    // On every partition, the one already there and one made after.
    await insert("310001", "2026-10-02", "paused");
    await c.query(
      "select ensure_month_partitions('wh.subscriptions'::regclass, '2026-12-01', '2026-12-31')",
    );
    await insert("310003", "2026-12-04", "paused");
    await expect(insert("310004", "2026-12-05", "skipped")).rejects.toThrow(
      /subscriptions_status_check/,
    );
    const statuses = async () =>
      (
        await c.query<{ id: string; status: string }>(
          `select subscription_id as id, status from wh.subscriptions
           where workspace_id = $1 order by subscription_id`,
          [ws],
        )
      ).rows;
    expect(await statuses()).toEqual([
      { id: "310001", status: "paused" },
      { id: "310002", status: "active" },
      { id: "310003", status: "paused" },
    ]);

    await migrateDown(c, before.at(-1) ?? null);
    // The paused go; every other subscription stays, and paused is refused again.
    expect(await statuses()).toEqual([{ id: "310002", status: "active" }]);
    await expect(insert("310005", "2026-12-06", "paused")).rejects.toThrow(
      /subscriptions_status_check/,
    );
    await c.query("delete from workspaces where id = $1", [ws]);
    await migrateUp(c);
  });

  it("0114 adds outbound clicks to the social days, null on the days already there, and its down drops it", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0114");
    await migrateUp(c);
    await migrateDown(c, before.at(-1) ?? null);
    const column = async () =>
      (
        await c.query<{ name: string; type: string; nullable: string }>(
          `select column_name as name, data_type as type, is_nullable as nullable
           from information_schema.columns
           where table_schema = 'wh' and table_name = 'social_account_daily'
             and column_name = 'outbound_clicks'`,
        )
      ).rows;
    expect(await column()).toEqual([]);
    const ws = "00000000-0000-4000-8000-000000000114";
    const brand = "00000000-0000-4000-8000-000000000213";
    const conn = "00000000-0000-4000-8000-000000000313";
    const run = "00000000-0000-4000-8000-000000000513";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0114')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    await c.query(
      `insert into connections (workspace_id, id, brand_id, provider, external_account_id, name)
       values ($1, $2, $3, 'pinterest', '1000000000001', 'c')`,
      [ws, conn, brand],
    );
    await c.query(
      "select ensure_month_partitions('wh.social_account_daily'::regclass, '2026-11-01', '2026-11-30')",
    );
    // A day already here keeps its values, and the new column is null on it: no data, not 0.
    await c.query(
      `insert into wh.social_account_daily (workspace_id, connection_id, date, account_id,
         source_tz, impressions, clicks, run_id)
       values ($1, $2, '2026-11-02', '1000000000001', 'UTC', 120, 9, $3)`,
      [ws, conn, run],
    );

    expect(await migrateUp(c)).toContain("0114_social_outbound_clicks");
    expect(await column()).toEqual([{ name: "outbound_clicks", type: "bigint", nullable: "YES" }]);
    const days = () =>
      c.query(
        `select date::text as date, impressions, clicks, outbound_clicks
         from wh.social_account_daily where workspace_id = $1 order by date`,
        [ws],
      );
    expect((await days()).rows).toEqual([
      { date: "2026-11-02", impressions: "120", clicks: "9", outbound_clicks: null },
    ]);
    // On every partition, new and old: a day lands with its outbound clicks, never below 0.
    await c.query(
      `insert into wh.social_account_daily (workspace_id, connection_id, date, account_id,
         source_tz, outbound_clicks, run_id)
       values ($1, $2, '2026-11-03', '1000000000001', 'UTC', 4, $3)`,
      [ws, conn, run],
    );
    expect((await days()).rows.map((r) => r.outbound_clicks)).toEqual([null, "4"]);
    await expect(
      c.query(
        `insert into wh.social_account_daily (workspace_id, connection_id, date, account_id,
           source_tz, outbound_clicks, run_id)
         values ($1, $2, '2026-11-04', '1000000000001', 'UTC', -1, $3)`,
        [ws, conn, run],
      ),
    ).rejects.toThrow(/outbound_clicks_check/);

    await migrateDown(c, before.at(-1) ?? null);
    expect(await column()).toEqual([]);
    // The days stay; only the column goes.
    const kept = await c.query(
      "select date::text as date from wh.social_account_daily where workspace_id = $1 order by date",
      [ws],
    );
    expect(kept.rows.map((r) => r.date)).toEqual(["2026-11-02", "2026-11-03"]);
    await c.query("delete from workspaces where id = $1", [ws]);
    await migrateUp(c);
  });

  it("0124 names the plugin that asked for AI text, never beside a person, and its down keeps the row", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0124");
    await migrateUp(c);
    const ws = "00000000-0000-4000-8000-000000000124";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0124')", [ws]);
    const insert = (plugin: string | null, user: string | null) =>
      c.query(
        `insert into ai_usage (workspace_id, id, plugin, user_id, provider, model, outcome)
         values ($1, gen_random_uuid(), $2, $3, 'openai', 'm', 'answered')`,
        [ws, plugin, user],
      );
    await insert("@example/host", null);
    await insert(null, ws);
    await expect(insert("@example/host", ws)).rejects.toThrow(/ai_usage_one_asker/);
    await expect(insert("", null)).rejects.toThrow(/ai_usage_plugin_check/);
    await migrateDown(c, before.at(-1) ?? null);
    const left = await c.query("select * from ai_usage where workspace_id = $1", [ws]);
    expect(left.rowCount).toBe(2);
    expect(left.rows[0]).not.toHaveProperty("plugin");
    await c.query("delete from workspaces where id = $1", [ws]);
    expect(await migrateUp(c)).toContain("0124_ai_usage_plugin");
  });

  it("0121 adds outside recipients and sends, and its down drops both and keeps members' sends", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0121");
    await migrateUp(c);
    const ws = "00000000-0000-4000-8000-000000000121";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0121')", [ws]);
    const send = (audience: string) =>
      c.query(
        `insert into plugin_emails (workspace_id, plugin, kind, audience, result)
         values ($1, 'p', 'report', $2, 'sent')`,
        [ws, audience],
      );
    await send("owners");
    await send("outside");
    await expect(send("everyone")).rejects.toThrow(/audience_check/);
    // Only a keyed hash fits where an address might be put by mistake.
    await expect(
      c.query(
        `insert into outside_recipients (workspace_id, id, plugin, kind, address_hash, secret_hash)
         values ($1, 'm0121aaaaaaaaaaa', 'p', 'report', 'client@example.com', $2)`,
        [ws, "0".repeat(64)],
      ),
    ).rejects.toThrow(/address_hash/);
    await migrateDown(c, before.at(-1) ?? null);
    expect(
      (await c.query("select audience from plugin_emails where workspace_id = $1", [ws])).rows,
    ).toEqual([{ audience: "owners" }]);
    expect(
      (await c.query("select to_regclass('public.outside_recipients') as t")).rows[0]?.t,
    ).toBeNull();
    await expect(send("outside")).rejects.toThrow(/audience_check/);
    await c.query("delete from workspaces where id = $1", [ws]);
    expect(await migrateUp(c)).toContain("0121_outside_email");
  });

  it("0120 names the plugin that made a share link, never beside a member, and its down keeps the link", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0120");
    await migrateUp(c);
    const ws = "00000000-0000-4000-8000-000000000120";
    const brand = "00000000-0000-4000-8000-000000000220";
    const user = "00000000-0000-4000-8000-000000000320";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0120')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    await c.query("insert into users (id, email) values ($1, 'm0120@example.com')", [user]);
    await c.query(
      "insert into memberships (workspace_id, user_id, role) values ($1, $2, 'owner')",
      [ws, user],
    );
    const insert = (id: string, plugin: string | null, by: string | null) =>
      c.query(
        `insert into share_links (workspace_id, link_id, brand_id, view_kind, view_id, secret_hash, token_sealed, plugin, created_by)
         values ($1, $2, $3, 'saved_report', $3, $4, 'x', $5, $6)`,
        [ws, id, brand, "0".repeat(64), plugin, by],
      );
    await insert("m0120aaaaaaaaaaa", "@example/host", null);
    await insert("m0120bbbbbbbbbbb", null, user);
    await insert("m0120ccccccccccc", null, null);
    await expect(insert("m0120ddddddddddd", "@example/host", user)).rejects.toThrow(
      /share_links_one_maker/,
    );
    await expect(insert("m0120eeeeeeeeeee", "", null)).rejects.toThrow(/share_links_plugin_check/);
    await migrateDown(c, before.at(-1) ?? null);
    const left = await c.query("select * from share_links where workspace_id = $1", [ws]);
    expect(left.rowCount).toBe(3);
    expect(left.rows[0]).not.toHaveProperty("plugin");
    await c.query("delete from workspaces where id = $1", [ws]);
    await c.query("delete from users where id = $1", [user]);
    expect(await migrateUp(c)).toContain("0120_plugin_share_links");
  });

  it("0117 adds post permalinks, null on the posts already there, checked as https and short, and its down drops them", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0117");
    await migrateUp(c);
    await migrateDown(c, before.at(-1) ?? null);
    const column = async () =>
      (
        await c.query<{ name: string; type: string; nullable: string }>(
          `select column_name as name, data_type as type, is_nullable as nullable
           from information_schema.columns
           where table_schema = 'wh' and table_name = 'social_posts' and column_name = 'permalink'`,
        )
      ).rows;
    expect(await column()).toEqual([]);
    const ws = "00000000-0000-4000-8000-000000000117";
    const brand = "00000000-0000-4000-8000-000000000217";
    const conn = "00000000-0000-4000-8000-000000000317";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0117')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    await c.query(
      `insert into connections (workspace_id, id, brand_id, provider, external_account_id, name)
       values ($1, $2, $3, 'instagram', '17841400000000001', 'c')`,
      [ws, conn, brand],
    );
    // A post already here keeps its name, and has no permalink until a sync reads it again.
    await c.query(
      `insert into wh.social_posts (workspace_id, connection_id, post_id, account_id, title, format)
       values ($1, $2, '17890000000000001', '17841400000000001', 'Old post', 'image')`,
      [ws, conn],
    );

    expect(await migrateUp(c)).toContain("0117_social_post_permalinks");
    expect(await column()).toEqual([{ name: "permalink", type: "text", nullable: "YES" }]);
    const posts = () =>
      c.query(
        "select post_id, title, permalink from wh.social_posts where workspace_id = $1 order by post_id",
        [ws],
      );
    expect((await posts()).rows).toEqual([
      { post_id: "17890000000000001", title: "Old post", permalink: null },
    ]);
    const insert = (id: string, permalink: string) =>
      c.query(
        `insert into wh.social_posts (workspace_id, connection_id, post_id, account_id, permalink)
         values ($1, $2, $3, '17841400000000001', $4)`,
        [ws, conn, id, permalink],
      );
    await insert("17890000000000002", "https://www.instagram.com/p/DemoShortcode1/");
    expect((await posts()).rows.map((r) => r.permalink)).toEqual([
      null,
      "https://www.instagram.com/p/DemoShortcode1/",
    ]);
    // Only an https address, and at most 2,048 characters.
    await expect(insert("17890000000000003", "http://www.instagram.com/p/x/")).rejects.toThrow(
      /permalink_check/,
    );
    await expect(insert("17890000000000004", "javascript:alert(1)")).rejects.toThrow(
      /permalink_check/,
    );
    await expect(
      insert("17890000000000005", `https://www.instagram.com/p/${"x".repeat(2048)}`),
    ).rejects.toThrow(/permalink_check/);

    await migrateDown(c, before.at(-1) ?? null);
    expect(await column()).toEqual([]);
    // The posts stay; only the column goes.
    const kept = await c.query(
      "select post_id from wh.social_posts where workspace_id = $1 order by post_id",
      [ws],
    );
    expect(kept.rows.map((r) => r.post_id)).toEqual(["17890000000000001", "17890000000000002"]);
    await c.query("delete from workspaces where id = $1", [ws]);
    await migrateUp(c);
  });

  it("0116 adds the affiliate tables with row level security, the daily facts partitioned, and its down drops them", async () => {
    const tables = [
      "wh.affiliate_action_daily",
      "wh.affiliate_click_daily",
      "wh.affiliate_partners",
    ];
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0116");
    await migrateUp(c);
    await migrateDown(c, before.at(-1) ?? null);
    expect((await publicTables(c)).filter((t) => tables.includes(t))).toEqual([]);

    expect(await migrateUp(c)).toContain("0116_wh_affiliate");
    expect((await publicTables(c)).filter((t) => tables.includes(t)).sort()).toEqual(tables);
    for (const table of tables) {
      const { rows } = await c.query<{ policy: string }>(
        "select policyname as policy from own_policies where schemaname = 'wh' and tablename = $1 order by 1",
        [table.slice("wh.".length)],
      );
      expect(rows.map((r) => r.policy)).toEqual(["system_all", "workspace_isolation"]);
      const { rows: rls } = await c.query<{ on: boolean; forced: boolean }>(
        "select relrowsecurity as on, relforcerowsecurity as forced from pg_class where oid = $1::regclass",
        [table],
      );
      expect(rls).toEqual([{ on: true, forced: true }]);
    }
    // The daily facts are partitioned by month; the partner dimension isn't.
    const { rows: kinds } = await c.query<{ t: string; kind: string }>(
      "select relname as t, relkind as kind from pg_class where oid = any($1::regclass[]) order by 1",
      [tables],
    );
    expect(kinds).toEqual([
      { t: "affiliate_action_daily", kind: "p" },
      { t: "affiliate_click_daily", kind: "p" },
      { t: "affiliate_partners", kind: "r" },
    ]);

    await migrateDown(c, before.at(-1) ?? null);
    expect((await publicTables(c)).filter((t) => tables.includes(t))).toEqual([]);
    await migrateUp(c);
  });

  it("0112 adds the call and form submission tables with row level security and brands' CallRail lead choices, and its down drops them", async () => {
    const tables = ["wh.call_daily", "wh.call_trackers", "wh.form_submission_daily"];
    const leadColumns = async () =>
      (
        await c.query<{ name: string }>(
          "select column_name as name from information_schema.columns where table_name = 'brands' and column_name in ('lead_call_rule', 'lead_forms') order by 1",
        )
      ).rows.map((r) => r.name);
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0112");
    await migrateUp(c);
    await migrateDown(c, before.at(-1) ?? null);
    expect((await publicTables(c)).filter((t) => tables.includes(t))).toEqual([]);
    expect(await leadColumns()).toEqual([]);

    expect(await migrateUp(c)).toContain("0112_wh_calls");
    expect((await publicTables(c)).filter((t) => tables.includes(t)).sort()).toEqual(tables);
    expect(await leadColumns()).toEqual(["lead_call_rule", "lead_forms"]);
    for (const table of tables) {
      const { rows } = await c.query<{ policy: string }>(
        "select policyname as policy from own_policies where schemaname = 'wh' and tablename = $1 order by 1",
        [table.slice("wh.".length)],
      );
      expect(rows.map((r) => r.policy)).toEqual(["system_all", "workspace_isolation"]);
      const { rows: rls } = await c.query<{ on: boolean; forced: boolean }>(
        "select relrowsecurity as on, relforcerowsecurity as forced from pg_class where oid = $1::regclass",
        [table],
      );
      expect(rls).toEqual([{ on: true, forced: true }]);
    }
    // The daily facts are partitioned by month; the tracker dimension isn't.
    const { rows: kinds } = await c.query<{ t: string; kind: string }>(
      "select relname as t, relkind as kind from pg_class where oid = any($1::regclass[]) order by 1",
      [tables],
    );
    expect(kinds).toEqual([
      { t: "call_daily", kind: "p" },
      { t: "call_trackers", kind: "r" },
      { t: "form_submission_daily", kind: "p" },
    ]);

    await migrateDown(c, before.at(-1) ?? null);
    expect((await publicTables(c)).filter((t) => tables.includes(t))).toEqual([]);
    expect(await leadColumns()).toEqual([]);
    await migrateUp(c);
  });

  it("0113 makes drop_expired_partition refuse the review tables, and its down lets it ask as before", async () => {
    const migration = loadMigrations().find((m) => m.id === "0113_keep_reviews_whole");
    if (!migration) throw new Error("0113_keep_reviews_whole is missing");
    // This month's partitions: too new before 0113, kept whole after it, checked first.
    const now = new Date();
    const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-01`;
    for (const table of ["review_daily", "review_product_daily"]) {
      await c.query("select ensure_month_partitions($1::regclass, $2::date, $2::date)", [
        `wh.${table}`,
        month,
      ]);
      const partition = `wh.${table}_p${month.slice(0, 7).replace("-", "")}`;
      const refusal = () =>
        c.query("select * from drop_expired_partition($1, '2000-01-01')", [partition]).then(
          () => "dropped",
          (e: { message: string }) => e.message,
        );
      expect(await refusal()).toBe(`${partition} is kept whole: retention never drops it`);
      await c.query(migration.down);
      expect(await refusal()).toMatch(/is not entirely before/);
      await c.query(migration.up);
      expect(await refusal()).toMatch(/kept whole/);
    }
    // CRM deals and subscriptions stay kept whole, both ways.
    await c.query(migration.down);
    const { rows } = await c.query<{ src: string }>(
      "select prosrc as src from pg_proc where proname = 'drop_expired_partition'",
    );
    expect(rows[0]?.src).toContain("('crm_deals', 'subscriptions')");
    await c.query(migration.up);
  });

  it("0110 adds the SEO rank and domain tables with row level security and brands' competitors, and its down drops them", async () => {
    const tables = [
      "wh.rank_keyword_daily",
      "wh.rank_keywords",
      "wh.seo_backlinks_monthly",
      "wh.seo_domain_monthly",
    ];
    const competitors = async () =>
      (
        await c.query(
          "select count(*)::int as n from information_schema.columns where table_name = 'brands' and column_name = 'seo_competitors'",
        )
      ).rows[0]?.n;
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0110");
    await migrateUp(c);
    await migrateDown(c, before.at(-1) ?? null);
    expect((await publicTables(c)).filter((t) => tables.includes(t))).toEqual([]);
    expect(await competitors()).toBe(0);

    expect(await migrateUp(c)).toContain("0110_seo_rank");
    expect((await publicTables(c)).filter((t) => tables.includes(t)).sort()).toEqual(tables);
    expect(await competitors()).toBe(1);
    for (const table of tables) {
      const { rows } = await c.query<{ policy: string }>(
        "select policyname as policy from own_policies where schemaname = 'wh' and tablename = $1 order by 1",
        [table.slice("wh.".length)],
      );
      expect(rows.map((r) => r.policy)).toEqual(["system_all", "workspace_isolation"]);
      const { rows: rls } = await c.query<{ on: boolean; forced: boolean }>(
        "select relrowsecurity as on, relforcerowsecurity as forced from pg_class where oid = $1::regclass",
        [table],
      );
      expect(rls).toEqual([{ on: true, forced: true }]);
    }
    // The facts are partitioned by month; the keyword dimension isn't.
    const { rows: kinds } = await c.query<{ t: string; kind: string }>(
      "select relname as t, relkind as kind from pg_class where oid = any($1::regclass[]) order by 1",
      [tables],
    );
    expect(kinds).toEqual([
      { t: "rank_keyword_daily", kind: "p" },
      { t: "rank_keywords", kind: "r" },
      { t: "seo_backlinks_monthly", kind: "p" },
      { t: "seo_domain_monthly", kind: "p" },
    ]);

    await migrateDown(c, before.at(-1) ?? null);
    expect((await publicTables(c)).filter((t) => tables.includes(t))).toEqual([]);
    expect(await competitors()).toBe(0);
    await migrateUp(c);
  });

  it("0109 adds wh.ad_change_events, wh.ad_settings_snapshot and an index of ads' days served, and its down drops them", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0109");
    await migrateUp(c);
    await migrateDown(c, before.at(-1) ?? null);
    const present = async () =>
      (
        await c.query(
          "select to_regclass('wh.ad_change_events') is not null as changes, to_regclass('wh.ad_settings_snapshot') is not null as settings, to_regclass('wh.ad_daily_served') is not null as served",
        )
      ).rows[0];
    expect(await present()).toEqual({ changes: false, settings: false, served: false });

    expect(await migrateUp(c)).toContain("0109_ad_change_events");
    expect(await present()).toEqual({ changes: true, settings: true, served: true });
    expect(
      (
        await c.query(
          "select relname as t, relrowsecurity as on, relforcerowsecurity as forced, relkind as kind from pg_class where oid in ('wh.ad_change_events'::regclass, 'wh.ad_settings_snapshot'::regclass) order by 1",
        )
      ).rows,
    ).toEqual([
      { t: "ad_change_events", on: true, forced: true, kind: "p" },
      { t: "ad_settings_snapshot", on: true, forced: true, kind: "p" },
    ]);

    await migrateDown(c, before.at(-1) ?? null);
    expect(await present()).toEqual({ changes: false, settings: false, served: false });
    await migrateUp(c);
  });

  it("0108 adds brand_notes and their change log with row level security, and its down drops them", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0108");
    await migrateUp(c);
    await migrateDown(c, before.at(-1) ?? null);
    const tables = async () =>
      (
        await c.query(
          "select to_regclass('brand_notes') is not null as notes, to_regclass('brand_note_changes') is not null as changes",
        )
      ).rows[0];
    expect(await tables()).toEqual({ notes: false, changes: false });

    expect(await migrateUp(c)).toContain("0108_brand_notes");
    expect(await tables()).toEqual({ notes: true, changes: true });
    expect(
      (
        await c.query(
          "select tablename as t, policyname as policy from own_policies where tablename in ('brand_notes', 'brand_note_changes') order by 1, 2",
        )
      ).rows,
    ).toEqual([
      { t: "brand_note_changes", policy: "system_all" },
      { t: "brand_note_changes", policy: "workspace_isolation" },
      { t: "brand_notes", policy: "system_all" },
      { t: "brand_notes", policy: "workspace_isolation" },
    ]);
    const ws = "00000000-0000-4000-8000-000000000108";
    const brand = "00000000-0000-4000-8000-000000000208";
    const other = "00000000-0000-4000-8000-000000000218";
    const conn = "00000000-0000-4000-8000-000000000308";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0108')", [ws]);
    for (const b of [brand, other]) {
      await c.query(
        `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
         values ($1, $2, 'b', 'UTC', 'USD')`,
        [ws, b],
      );
    }
    await c.query(
      `insert into connections (workspace_id, id, brand_id, provider, external_account_id, name)
       values ($1, $2, $3, 'meta-ads', 'a', 'c')`,
      [ws, conn, brand],
    );
    const note = (
      id: string,
      opts: { brand?: string; ends?: string; conn?: string; campaign?: string; body?: string } = {},
    ) =>
      c.query(
        `insert into brand_notes (workspace_id, id, brand_id, starts_on, ends_on, body, connection_id, campaign_id)
         values ($1, $2, $3, '2026-03-01', $4, $5, $6, $7)`,
        [
          ws,
          id,
          opts.brand ?? brand,
          opts.ends ?? null,
          opts.body ?? "Sale started",
          opts.conn ?? null,
          opts.campaign ?? null,
        ],
      );
    await note("00000000-0000-4000-8000-000000000408", {
      conn,
      campaign: "c1",
      ends: "2026-03-05",
    });
    // A run of days ends after it starts; a campaign comes with its connection; text is trimmed.
    await expect(
      note("00000000-0000-4000-8000-000000000409", { ends: "2026-03-01" }),
    ).rejects.toThrow(/check/);
    await expect(note("00000000-0000-4000-8000-000000000410", { campaign: "c1" })).rejects.toThrow(
      /check/,
    );
    await expect(note("00000000-0000-4000-8000-000000000411", { body: " padded" })).rejects.toThrow(
      /check/,
    );
    // Only the brand's own connection.
    await expect(
      note("00000000-0000-4000-8000-000000000412", { brand: other, conn }),
    ).rejects.toThrow(/foreign key/);
    await c.query(
      `insert into brand_note_changes (workspace_id, id, note_id, action, detail)
       values ($1, $2, $3, 'created', '{"action":"created"}')`,
      [ws, "00000000-0000-4000-8000-000000000508", "00000000-0000-4000-8000-000000000408"],
    );
    // A connection's scoped notes go with it, and their logs with them.
    await c.query("delete from connections where id = $1", [conn]);
    expect(
      (
        await c.query(
          "select (select count(*) from brand_notes)::int + (select count(*) from brand_note_changes)::int as n",
        )
      ).rows[0]?.n,
    ).toBe(0);

    await migrateDown(c, before.at(-1) ?? null);
    expect(await tables()).toEqual({ notes: false, changes: false });
    await c.query("delete from workspaces where id = $1", [ws]);
    await migrateUp(c);
  });

  it("0097 takes Reddit apps, and its down removes them", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0097");
    await migrateDown(c, before.at(-1) ?? null);
    const ws = "00000000-0000-4000-8000-000000000097";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0097')", [ws]);
    const add = (kind: string, clientId: string) =>
      c.query(
        `insert into platform_apps (workspace_id, id, kind, label, client_id, sealed)
         values ($1, gen_random_uuid(), $2, 'app', $3, 'tv1.1.sealed')`,
        [ws, kind, clientId],
      );
    const kinds = async () =>
      (
        await c.query<{ kind: string }>(
          "select kind from platform_apps where workspace_id = $1 order by kind",
          [ws],
        )
      ).rows.map((r) => r.kind);
    await expect(add("reddit", "reddit-client-0")).rejects.toThrow(/platform_apps_kind_check/);
    await add("snapchat", "snap-client-1");

    expect(await migrateUp(c)).toContain("0097_reddit_apps");
    await add("reddit", "reddit-client-1");
    expect(await kinds()).toEqual(["reddit", "snapchat"]);

    await migrateDown(c, before.at(-1) ?? null);
    // The Reddit app goes; every other kind stays.
    expect(await kinds()).toEqual(["snapchat"]);
    await expect(add("reddit", "reddit-client-2")).rejects.toThrow(/platform_apps_kind_check/);
    await c.query("delete from workspaces where id = $1", [ws]);
    await migrateUp(c);
  });

  it("0096 takes Snapchat apps, and its down removes them", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0096");
    await migrateDown(c, before.at(-1) ?? null);
    const ws = "00000000-0000-4000-8000-000000000096";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0096')", [ws]);
    const add = (kind: string, clientId: string) =>
      c.query(
        `insert into platform_apps (workspace_id, id, kind, label, client_id, sealed)
         values ($1, gen_random_uuid(), $2, 'app', $3, 'tv1.1.sealed')`,
        [ws, kind, clientId],
      );
    const kinds = async () =>
      (
        await c.query<{ kind: string }>(
          "select kind from platform_apps where workspace_id = $1 order by kind",
          [ws],
        )
      ).rows.map((r) => r.kind);
    await expect(add("snapchat", "snap-client-0")).rejects.toThrow(/platform_apps_kind_check/);
    await add("pinterest", "1500001");

    expect(await migrateUp(c)).toContain("0096_snapchat_apps");
    await add("snapchat", "snap-client-1");
    expect(await kinds()).toEqual(["pinterest", "snapchat"]);

    await migrateDown(c, before.at(-1) ?? null);
    // The Snapchat app goes; every other kind stays.
    expect(await kinds()).toEqual(["pinterest"]);
    await expect(add("snapchat", "snap-client-2")).rejects.toThrow(/platform_apps_kind_check/);
    await c.query("delete from workspaces where id = $1", [ws]);
    await migrateUp(c);
  });

  it("0098 takes Amazon apps, and its down removes them", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0098");
    await migrateDown(c, before.at(-1) ?? null);
    const ws = "00000000-0000-4000-8000-000000000098";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0098')", [ws]);
    const add = (kind: string, clientId: string) =>
      c.query(
        `insert into platform_apps (workspace_id, id, kind, label, client_id, sealed)
         values ($1, gen_random_uuid(), $2, 'app', $3, 'tv1.1.sealed')`,
        [ws, kind, clientId],
      );
    const kinds = async () =>
      (
        await c.query<{ kind: string }>(
          "select kind from platform_apps where workspace_id = $1 order by kind",
          [ws],
        )
      ).rows.map((r) => r.kind);
    await expect(add("amazon", "amzn1.application-oa2-client.0")).rejects.toThrow(
      /platform_apps_kind_check/,
    );
    await add("snapchat", "snap-client-1");

    expect(await migrateUp(c)).toContain("0098_amazon_apps");
    await add("amazon", "amzn1.application-oa2-client.1");
    expect(await kinds()).toEqual(["amazon", "snapchat"]);

    await migrateDown(c, before.at(-1) ?? null);
    // The Amazon app goes; every other kind stays.
    expect(await kinds()).toEqual(["snapchat"]);
    await expect(add("amazon", "amzn1.application-oa2-client.2")).rejects.toThrow(
      /platform_apps_kind_check/,
    );
    await c.query("delete from workspaces where id = $1", [ws]);
    await migrateUp(c);
  });

  it("0060 adds each member's last active time, not yet for everyone, and its down drops it", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0060");
    await migrateDown(c, before.at(-1) ?? null);
    const ws = "00000000-0000-4000-8000-000000000060";
    const user = "00000000-0000-4000-8000-000000000061";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'w-0060')", [ws]);
    await c.query("insert into users (id, email) values ($1, 'm0060@example.com')", [user]);
    await c.query(
      "insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')",
      [ws, user],
    );
    expect(await migrateUp(c)).toContain("0060_member_last_active");
    const { rows } = await c.query<{ last_active_at: Date | null }>(
      "select last_active_at from memberships where user_id = $1",
      [user],
    );
    expect(rows).toEqual([{ last_active_at: null }]);
    await c.query("update memberships set last_active_at = now() where user_id = $1", [user]);

    await migrateDown(c, before.at(-1) ?? null);
    const { rows: columns } = await c.query(
      "select 1 from information_schema.columns where table_name = 'memberships' and column_name = 'last_active_at'",
    );
    expect(columns).toEqual([]);
    const { rows: kept } = await c.query("select role from memberships where user_id = $1", [user]);
    expect(kept).toEqual([{ role: "member" }]);
    await c.query("delete from workspaces where id = $1", [ws]);
    await c.query("delete from users where id = $1", [user]);
    await migrateUp(c);
  });

  it("0074 adds sync runs behind RLS, gone with their workspace, and its down drops them", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0074");
    await migrateDown(c, before.at(-1) ?? null);
    expect(await publicTables(c)).not.toContain("public.sync_runs");
    expect(await migrateUp(c)).toContain("0074_sync_runs");
    expect(await publicTables(c)).toContain("public.sync_runs");
    const ws = "00000000-0000-4000-8000-000000000074";
    const connection = "00000000-0000-4000-8000-000000000075";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'w-0074')", [ws]);
    await c.query("insert into sync_runs (workspace_id, connection_id) values ($1, $2)", [
      ws,
      connection,
    ]);
    const { rows } = await c.query<{ state: string; finished_at: Date | null }>(
      "select state, finished_at from sync_runs where workspace_id = $1",
      [ws],
    );
    expect(rows).toEqual([{ state: "running", finished_at: null }]);
    // A finished run has its finish time, a running one none, and a run never ends before it starts.
    await expect(
      c.query("update sync_runs set state = 'succeeded' where workspace_id = $1", [ws]),
    ).rejects.toThrow(/sync_runs_finished/);
    await expect(
      c.query(
        "update sync_runs set state = 'failed', finished_at = started_at - interval '1 second' where workspace_id = $1",
        [ws],
      ),
    ).rejects.toThrow(/sync_runs_order/);
    await expect(
      c.query("update sync_runs set state = 'queued' where workspace_id = $1", [ws]),
    ).rejects.toThrow();
    await c.query("delete from workspaces where id = $1", [ws]);
    const { rows: gone } = await c.query("select 1 from sync_runs");
    expect(gone).toEqual([]);

    await migrateDown(c, before.at(-1) ?? null);
    expect(await publicTables(c)).not.toContain("public.sync_runs");
    await migrateUp(c);
  });

  it("0080 adds the scopes a login's sign-in granted, null for logins already here, and its down drops it", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0080");
    await migrateDown(c, before.at(-1) ?? null);
    const ws = "00000000-0000-4000-8000-000000000801";
    const existing = "00000000-0000-4000-8000-000000000802";
    const later = "00000000-0000-4000-8000-000000000803";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'w-0080')", [ws]);
    await c.query(
      "insert into logins (workspace_id, id, provider, label, identity_key) values ($1, $2, 'ga4', 'l', 'k1')",
      [ws, existing],
    );
    expect(await migrateUp(c)).toContain("0080_login_granted_scopes");
    await c.query(
      `insert into logins (workspace_id, id, provider, label, identity_key, granted_scopes)
       values ($1, $2, 'gsc', 'l', 'k2', array['openid'])`,
      [ws, later],
    );
    const { rows } = await c.query<{ id: string; scopes: string[] | null }>(
      "select id, granted_scopes as scopes from logins where workspace_id = $1 order by id",
      [ws],
    );
    expect(rows).toEqual([
      { id: existing, scopes: null },
      { id: later, scopes: ["openid"] },
    ]);

    await migrateDown(c, before.at(-1) ?? null);
    const { rows: columns } = await c.query(
      "select 1 from information_schema.columns where table_name = 'logins' and column_name = 'granted_scopes'",
    );
    expect(columns).toEqual([]);
    const { rows: kept } = await c.query("select id from logins where workspace_id = $1", [ws]);
    expect(kept).toHaveLength(2);
    await c.query("delete from workspaces where id = $1", [ws]);
    await migrateUp(c);
  });

  it("0079 adds blends, their change log and offers behind RLS, gone with their brand, and its down drops them", async () => {
    const tables = ["public.blend_changes", "public.blend_offers", "public.blends"];
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0079");
    await migrateDown(c, before.at(-1) ?? null);
    for (const t of tables) expect(await publicTables(c)).not.toContain(t);
    // Up to 0091 only: 0092 drops the offers (ADR 0045).
    expect(await migrateUp(c, through("0091"))).toContain("0079_blends");
    expect(await publicTables(c)).toEqual(expect.arrayContaining(tables));

    const ws = "00000000-0000-4000-8000-000000000791";
    const brand = "00000000-0000-4000-8000-000000000792";
    const user = "00000000-0000-4000-8000-000000000793";
    const blend = "00000000-0000-4000-8000-000000000794";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'w-0079')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    await c.query("insert into users (id, email) values ($1, 'blend-0079@example.com')", [user]);
    await c.query(
      "insert into memberships (workspace_id, user_id, role) values ($1, $2, 'admin')",
      [ws, user],
    );
    const definition = JSON.stringify({ kind: "sum", parts: ["spend@meta-ads"] });
    await c.query(
      `insert into blends (workspace_id, id, brand_id, key, label, direction, definition, created_by)
       values ($1, $2, $3, 'total', 'Total', 'neutral', $4, $5)`,
      [ws, blend, brand, definition, user],
    );
    // One per key per brand, and the key, label and direction keep their grammar.
    for (const [key, label, direction] of [
      ["total", "Total", "up"],
      ["Total", "Total", "up"],
      ["other", " Total", "up"],
      ["other", "Total", "sideways"],
    ]) {
      await expect(
        c.query(
          `insert into blends (workspace_id, id, brand_id, key, label, direction, definition)
           values ($1, gen_random_uuid(), $2, $3, $4, $5, $6)`,
          [ws, brand, key, label, direction, definition],
        ),
      ).rejects.toThrow();
    }
    // A change's detail names its own action.
    await c.query(
      `insert into blend_changes (workspace_id, id, blend_id, action, detail, changed_by)
       values ($1, gen_random_uuid(), $2, 'archived', '{"action":"archived"}', $3)`,
      [ws, blend, user],
    );
    await expect(
      c.query(
        `insert into blend_changes (workspace_id, id, blend_id, action, detail)
         values ($1, gen_random_uuid(), $2, 'restored', '{"action":"archived"}')`,
        [ws, blend],
      ),
    ).rejects.toThrow();
    // An offer is open with no decision, decided with a time, and only an accepted one has a blend.
    const offer = JSON.stringify({
      key: "total",
      label: "Total",
      direction: "neutral",
      definition,
    });
    await c.query(
      `insert into blend_offers (workspace_id, id, brand_id, origin, key, blend)
       values ($1, gen_random_uuid(), $2, 'setup', 'total', $3)`,
      [ws, brand, offer],
    );
    await expect(
      c.query("update blend_offers set status = 'declined' where workspace_id = $1", [ws]),
    ).rejects.toThrow(/blend_offers_decided/);
    await expect(
      c.query("update blend_offers set blend_id = $2 where workspace_id = $1", [ws, blend]),
    ).rejects.toThrow(/blend_offers_blend/);
    await expect(
      c.query(
        `insert into blend_offers (workspace_id, id, brand_id, origin, key, blend)
         values ($1, gen_random_uuid(), $2, 'setup', 'other', $3)`,
        [ws, brand, offer],
      ),
    ).rejects.toThrow();
    await c.query(
      `update blend_offers set status = 'accepted', decided_at = now(), decided_by = $2,
         blend_id = $3 where workspace_id = $1`,
      [ws, user, blend],
    );
    // A member leaving keeps what they made, unattributed; deleting the blend keeps the offer.
    await c.query("delete from memberships where workspace_id = $1", [ws]);
    const { rows: made } = await c.query(
      `select b.created_by, ch.changed_by, o.decided_by
       from blends b, blend_changes ch, blend_offers o where b.workspace_id = $1`,
      [ws],
    );
    expect(made).toEqual([{ created_by: null, changed_by: null, decided_by: null }]);
    await c.query("delete from blends where id = $1", [blend]);
    const { rows: offers } = await c.query<{ status: string; blend_id: string | null }>(
      "select status, blend_id from blend_offers where workspace_id = $1",
      [ws],
    );
    expect(offers).toEqual([{ status: "accepted", blend_id: null }]);
    expect((await c.query("select 1 from blend_changes")).rows).toEqual([]);
    // Everything goes with the brand.
    await c.query(
      `insert into blends (workspace_id, id, brand_id, key, label, direction, definition)
       values ($1, $2, $3, 'total', 'Total', 'neutral', $4)`,
      [ws, blend, brand, definition],
    );
    await c.query("delete from brands where id = $1", [brand]);
    for (const t of tables) expect((await c.query(`select 1 from ${t}`)).rows, t).toEqual([]);
    await c.query("delete from workspaces where id = $1", [ws]);
    await c.query("delete from users where id = $1", [user]);

    await migrateDown(c, before.at(-1) ?? null);
    for (const t of tables) expect(await publicTables(c)).not.toContain(t);
    await migrateUp(c);
  });

  it("0082 turns MCP on for workspaces with a live key, off otherwise, and its down drops it", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0082");
    await migrateDown(c, before.at(-1) ?? null);
    const [live, revoked, none, later] = ["1", "2", "3", "4"].map(
      (n) => `00000000-0000-4000-8000-00000000082${n}`,
    ) as [string, string, string, string];
    const hash = "0".repeat(64);
    for (const [ws, slug] of [
      [live, "m0082-live"],
      [revoked, "m0082-revoked"],
      [none, "m0082-none"],
    ] as const) {
      await c.query("insert into workspaces (id, name, slug) values ($1, 'w', $2)", [ws, slug]);
    }
    await c.query(
      `insert into api_keys (workspace_id, key_id, name, secret_hash, revoked_at) values
         ($1, 'm0082live0000000', 'k', $3, null),
         ($2, 'm0082revoked0000', 'k', $3, now()),
         ($1, 'm0082old00000000', 'k', $3, now())`,
      [live, revoked, hash],
    );
    expect(await migrateUp(c)).toContain("0082_mcp_switch");
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0082-later')", [
      later,
    ]);
    const { rows: switches } = await c.query(
      "select slug, mcp_enabled from workspaces where id = any($1) order by slug",
      [[live, revoked, none, later]],
    );
    expect(switches).toEqual([
      { slug: "m0082-later", mcp_enabled: false },
      { slug: "m0082-live", mcp_enabled: true },
      { slug: "m0082-none", mcp_enabled: false },
      { slug: "m0082-revoked", mcp_enabled: false },
    ]);
    const { rows: purposes } = await c.query(
      "select distinct purpose from api_keys where workspace_id = any($1)",
      [[live, revoked]],
    );
    expect(purposes).toEqual([{ purpose: "api" }]);
    // One live MCP key per workspace; revoked ones don't count.
    const mcpKey = (id: string) =>
      c.query(
        `insert into api_keys (workspace_id, key_id, name, secret_hash, purpose)
         values ($1, $2, 'MCP', $3, 'mcp')`,
        [live, id, hash],
      );
    await mcpKey("m0082mcp00000001");
    await expect(mcpKey("m0082mcp00000002")).rejects.toThrow(/api_keys_one_live_mcp/);
    await c.query("update api_keys set revoked_at = now() where key_id = 'm0082mcp00000001'");
    await mcpKey("m0082mcp00000002");
    await expect(
      c.query("update api_keys set purpose = 'other' where key_id = 'm0082mcp00000002'"),
    ).rejects.toThrow(/api_keys_purpose/);

    await migrateDown(c, before.at(-1) ?? null);
    const { rows: columns } = await c.query(
      `select column_name from information_schema.columns
       where (table_name = 'workspaces' and column_name = 'mcp_enabled')
          or (table_name = 'api_keys' and column_name = 'purpose')`,
    );
    expect(columns).toEqual([]);
    const { rows: kept } = await c.query(
      "select count(*)::int as n from api_keys where workspace_id = any($1)",
      [[live, revoked]],
    );
    expect(kept).toEqual([{ n: 5 }]);
    await c.query("delete from workspaces where id = any($1)", [[live, revoked, none, later]]);
    await migrateUp(c);
  });

  it("0083 lets a target name its source or a blend, and its down drops those targets", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0083");
    await migrateDown(c, before.at(-1) ?? null);
    const ws = "00000000-0000-4000-8000-000000000831";
    const brand = "00000000-0000-4000-8000-000000000832";
    const engagement = "00000000-0000-4000-8000-000000000833";
    const sheet = "00000000-0000-4000-8000-0000000008ff";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'w-0083')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    await c.query(
      "insert into engagements (workspace_id, id, brand_id, name) values ($1, $2, $3, 'e')",
      [ws, engagement, brand],
    );
    let n = 0;
    const target = (key: string) =>
      c.query(
        `insert into targets (workspace_id, id, brand_id, engagement_id, metric_key, rule, period, reads)
         values ($1, $2, $3, $4, $5, 'reach', 'month', 'brand')`,
        [
          ws,
          `00000000-0000-4000-8000-0000000008${String(n++).padStart(2, "0")}`,
          brand,
          engagement,
          key,
        ],
      );
    await target("spend");
    await expect(target("spend@meta-ads")).rejects.toThrow(/targets_metric_key_check/);

    // Up to 0092 only: 0093 takes blends out of a target's key (ADR 0045).
    expect(await migrateUp(c, through("0092"))).toContain("0083_sourced_targets");
    for (const key of ["spend@meta-ads", `custom.calls@${sheet}`, "blend.total_ad_spend"]) {
      await target(key);
    }
    for (const key of ["Spend", "spend@", "spend@Meta", "custom.calls", "blend.Total", "blend."]) {
      await expect(target(key)).rejects.toThrow(/targets_metric_key_check/);
    }

    await migrateDown(c, before.at(-1) ?? null);
    const { rows } = await c.query("select metric_key from targets where workspace_id = $1", [ws]);
    expect(rows).toEqual([{ metric_key: "spend" }]);
    await expect(target("blend.total_ad_spend")).rejects.toThrow(/targets_metric_key_check/);
    await c.query("delete from workspaces where id = $1", [ws]);
    await migrateUp(c);
  });

  it("0089 lets a target name a custom metric or a picked field, and its down drops those targets", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0089");
    await migrateDown(c, before.at(-1) ?? null);
    const ws = "00000000-0000-4000-8000-000000000891";
    const brand = "00000000-0000-4000-8000-000000000892";
    const engagement = "00000000-0000-4000-8000-000000000893";
    const sheet = "00000000-0000-4000-8000-0000000008fe";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'w-0089')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    await c.query(
      "insert into engagements (workspace_id, id, brand_id, name) values ($1, $2, $3, 'e')",
      [ws, engagement, brand],
    );
    let n = 0;
    const target = (key: string) =>
      c.query(
        `insert into targets (workspace_id, id, brand_id, engagement_id, metric_key, rule, period, reads)
         values ($1, $2, $3, $4, $5, 'reach', 'month', 'brand')`,
        [
          ws,
          `00000000-0000-4000-8000-0000000009${String(n++).padStart(2, "0")}`,
          brand,
          engagement,
          key,
        ],
      );
    await target("spend@meta-ads");
    await expect(target("metric.purchases@ga4")).rejects.toThrow(/targets_metric_key_check/);

    // Up to 0092 only: 0093 takes blends out of a target's key (ADR 0045).
    expect(await migrateUp(c, through("0092"))).toContain("0089_target_metric_keys");
    for (const key of [
      "metric.purchases@ga4",
      `metric.calls_doubled@${sheet}`,
      "field.all_conversions_value@google-ads",
      "field.custom_event.quote_value@ga4",
      // 0083's keys still hold.
      "spend",
      `custom.calls@${sheet}`,
      "blend.total_ad_spend",
    ]) {
      await target(key);
    }
    for (const key of [
      "metric.Purchases@ga4",
      "metric.purchases@GA4",
      "field.quote@",
      "field.Quote@ga4",
      `field.quote@${sheet}`,
      "metrics.purchases@ga4",
    ]) {
      await expect(target(key), key).rejects.toThrow(/targets_metric_key_check/);
    }

    await migrateDown(c, before.at(-1) ?? null);
    const { rows } = await c.query(
      "select metric_key from targets where workspace_id = $1 order by metric_key",
      [ws],
    );
    expect(rows.map((r) => r.metric_key)).toEqual([
      "blend.total_ad_spend",
      `custom.calls@${sheet}`,
      "spend",
      "spend@meta-ads",
    ]);
    await expect(target("metric.purchases@ga4")).rejects.toThrow(/targets_metric_key_check/);
    await c.query("delete from workspaces where id = $1", [ws]);
    await migrateUp(c);
  });

  it("0088 gives blends a unit, filled in from their parts, required of a calculated one, and its down drops it", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0088");
    await migrateDown(c, before.at(-1) ?? null);
    const ws = "00000000-0000-4000-8000-000000000881";
    const brand = "00000000-0000-4000-8000-000000000882";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'w-0088')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    const sheet = "6f1c2b4e-1d2a-4f3b-9c8d-0a1b2c3d4e5f";
    const ratio = (numerator: string, denominator: string, multiplier = 1) => ({
      kind: "ratio",
      numerator: [numerator],
      denominator: [denominator],
      multiplier,
    });
    const made: [string, object][] = [
      ["spend_all", { kind: "sum", parts: ["spend@google-ads", "spend@meta-ads"] }],
      ["clicks_all", { kind: "sum", parts: ["clicks@google-ads", "clicks@meta-ads"] }],
      ["calls_all", { kind: "sum", parts: [`custom.calls@${sheet}`, "ad_leads@meta-ads"] }],
      ["seconds_all", { kind: "sum", parts: ["engagement_seconds@ga4"] }],
      ["cpo", ratio("spend@meta-ads", "orders@shopify")],
      ["mer", ratio("revenue@shopify", "spend@meta-ads")],
      ["ctr_all", ratio("clicks@meta-ads", "impressions@google-ads", 100)],
    ];
    for (const [key, definition] of made) {
      await c.query(
        `insert into blends (workspace_id, id, brand_id, key, label, direction, definition)
         values ($1, gen_random_uuid(), $2, $3, 'B', 'up', $4)`,
        [ws, brand, key, JSON.stringify(definition)],
      );
    }
    // Up to 0092 only: 0093 drops the blends (ADR 0045).
    expect(await migrateUp(c, through("0092"))).toContain("0088_blend_units");
    const { rows } = await c.query<{ key: string; unit: string }>(
      "select key, unit from blends where workspace_id = $1 order by key",
      [ws],
    );
    expect(Object.fromEntries(rows.map((r) => [r.key, r.unit]))).toEqual({
      spend_all: "currency",
      clicks_all: "count",
      calls_all: "count",
      seconds_all: "seconds",
      cpo: "currency",
      mer: "ratio",
      ctr_all: "percent",
    });
    // A calculated blend says what it's in; a unit keeps the catalog's grammar.
    const calculated = JSON.stringify({
      kind: "calculated",
      definition: {
        kind: "calculated",
        op: "divide",
        left: { kind: "metric", key: "spend@google-ads" },
        right: { kind: "metric", key: "clicks@meta-ads" },
      },
    });
    const insert = (key: string, unit: string | null) =>
      c.query(
        `insert into blends (workspace_id, id, brand_id, key, label, direction, unit, definition)
         values ($1, gen_random_uuid(), $2, $3, 'B', 'up', $4, $5)`,
        [ws, brand, key, unit, calculated],
      );
    await expect(insert("no_unit", null)).rejects.toThrow(/blends_calculated_unit/);
    await expect(insert("bad_unit", "money")).rejects.toThrow();
    await insert("cpc_all", "currency");
    await c.query("delete from workspaces where id = $1", [ws]);

    await migrateDown(c, before.at(-1) ?? null);
    const { rows: columns } = await c.query(
      "select 1 from information_schema.columns where table_name = 'blends' and column_name = 'unit'",
    );
    expect(columns).toEqual([]);
    await migrateUp(c);
  });

  it("0093 copies blends into custom metrics, points what read them at those, and drops blends; its down brings the tables back empty", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0093");
    await migrateDown(c, before.at(-1) ?? null);
    const ws = "00000000-0000-4000-8000-000000000931";
    const brand = "00000000-0000-4000-8000-000000000932";
    const engagement = "00000000-0000-4000-8000-000000000933";
    const report = "00000000-0000-4000-8000-000000000934";
    const archived = "00000000-0000-4000-8000-000000000935";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'w-0093')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    await c.query(
      "insert into engagements (workspace_id, id, brand_id, name) values ($1, $2, $3, 'e')",
      [ws, engagement, brand],
    );
    const metric = (key: string) => ({ kind: "metric", key });
    const blend = (key: string, definition: object, unit: string | null, id?: string) =>
      c.query(
        `insert into blends (workspace_id, id, brand_id, key, label, direction, unit, definition, archived_at)
         values ($1, $2, $3, $4, $5, 'up', $6, $7, $8)`,
        [
          ws,
          id ?? randomUUID(),
          brand,
          key,
          `Blend ${key}`,
          unit,
          JSON.stringify(definition),
          id === archived ? new Date(Date.now() + 60_000) : null,
        ],
      );
    await blend(
      "spend_all",
      { kind: "sum", parts: ["spend@google-ads", "spend@meta-ads"] },
      "currency",
    );
    await blend(
      "cpo",
      {
        kind: "ratio",
        numerator: ["spend@meta-ads"],
        denominator: ["orders@shopify"],
        multiplier: 1,
      },
      "currency",
    );
    await blend(
      "ctr_all",
      {
        kind: "ratio",
        numerator: ["clicks@meta-ads"],
        denominator: ["impressions@google-ads"],
        multiplier: 100,
      },
      "percent",
      archived,
    );
    await blend("one_part", { kind: "sum", parts: ["spend@meta-ads"] }, "currency");
    await blend(
      "calc",
      {
        kind: "calculated",
        definition: {
          kind: "calculated",
          op: "divide",
          left: metric("blend.spend_all"),
          right: metric("orders@shopify"),
        },
      },
      "currency",
    );
    // A custom metric already has this key: the blend isn't copied.
    await blend("taken", { kind: "sum", parts: ["spend@meta-ads"] }, "currency");
    const reads = (key: string) =>
      JSON.stringify({
        kind: "calculated",
        op: "multiply",
        left: metric(key),
        right: { kind: "number", value: 2 },
      });
    for (const [key, definition] of [
      ["taken", reads("spend@meta-ads")],
      ["reads_blend", reads("blend.spend_all")],
    ] as const) {
      await c.query(
        `insert into custom_metrics (workspace_id, id, brand_id, key, source, label, unit, direction, definition)
         values ($1, gen_random_uuid(), $2, $3, 'meta-ads', 'M', 'currency', 'up', $4)`,
        [ws, brand, key, definition],
      );
    }
    const kpis = JSON.stringify({
      tabs: [
        {
          modules: [
            {
              metrics: ["blend.spend_all", "spend@meta-ads"],
              directions: { "blend.spend_all": "down" },
            },
          ],
        },
      ],
    });
    await c.query(
      `insert into reports (workspace_id, id, brand_id, name, definition) values ($1, $2, $3, 'r', $4)`,
      [ws, report, brand, kpis],
    );
    await c.query(
      `insert into report_versions (workspace_id, id, report_id, name, definition)
       values ($1, gen_random_uuid(), $2, 'r', $3)`,
      [ws, report, kpis],
    );
    await c.query(
      `insert into report_templates (workspace_id, id, kind, name, purpose, definition)
       values ($1, gen_random_uuid(), 'report', 't-0093', '', $2)`,
      [ws, kpis],
    );
    await c.query(
      `insert into targets (workspace_id, id, brand_id, engagement_id, metric_key, rule, period, reads)
       values ($1, gen_random_uuid(), $2, $3, 'blend.cpo', 'reach', 'month', 'brand')`,
      [ws, brand, engagement],
    );

    expect(await migrateUp(c)).toContain("0093_blends_to_custom_metrics");
    expect(await publicTables(c)).not.toContain("public.blends");
    expect(await publicTables(c)).not.toContain("public.blend_changes");
    const { rows: copied } = await c.query<{
      key: string;
      source: string | null;
      unit: string;
      definition: unknown;
      archived: boolean;
    }>(
      `select key, source, unit, definition, archived_at is not null as archived
       from custom_metrics where workspace_id = $1 order by key`,
      [ws],
    );
    const byKey = Object.fromEntries(copied.map((r) => [r.key, r]));
    expect(Object.keys(byKey)).toEqual([
      "calc",
      "cpo",
      "ctr_all",
      "one_part",
      "reads_blend",
      "spend_all",
      "taken",
    ]);
    expect(byKey.spend_all).toMatchObject({
      source: null,
      unit: "currency",
      archived: false,
      definition: {
        kind: "calculated",
        op: "add",
        left: metric("spend@google-ads"),
        right: metric("spend@meta-ads"),
      },
    });
    expect(byKey.cpo?.definition).toEqual({
      kind: "calculated",
      op: "divide",
      left: metric("spend@meta-ads"),
      right: metric("orders@shopify"),
    });
    expect(byKey.ctr_all).toMatchObject({
      unit: "percent",
      archived: true,
      definition: {
        kind: "calculated",
        op: "multiply",
        left: {
          kind: "calculated",
          op: "divide",
          left: metric("clicks@meta-ads"),
          right: metric("impressions@google-ads"),
        },
        right: { kind: "number", value: 100 },
      },
    });
    expect(byKey.one_part?.definition).toEqual({
      kind: "calculated",
      op: "multiply",
      left: metric("spend@meta-ads"),
      right: { kind: "number", value: 1 },
    });
    // What read a blend reads the custom metric now: a calculated blend, a custom metric.
    expect(byKey.calc?.definition).toMatchObject({ left: metric("metric.spend_all") });
    expect(byKey.reads_blend?.definition).toMatchObject({ left: metric("metric.spend_all") });
    // The custom metric that held the key first is as it was.
    expect(byKey.taken).toMatchObject({
      source: "meta-ads",
      definition: { left: metric("spend@meta-ads") },
    });
    const { rows: changes } = await c.query<{ key: string; action: string }>(
      `select m.key, ch.action from custom_metric_changes ch
       join custom_metrics m on m.workspace_id = ch.workspace_id and m.id = ch.custom_metric_id
       where ch.workspace_id = $1 order by m.key, ch.changed_at`,
      [ws],
    );
    expect(changes).toEqual([
      { key: "calc", action: "created" },
      { key: "cpo", action: "created" },
      { key: "ctr_all", action: "created" },
      { key: "ctr_all", action: "archived" },
      { key: "one_part", action: "created" },
      { key: "spend_all", action: "created" },
    ]);
    for (const [table, column] of [
      ["reports", "definition"],
      ["report_versions", "definition"],
      ["report_templates", "definition"],
    ] as const) {
      const { rows } = await c.query(
        `select ${column}::text as d from ${table} where workspace_id = $1`,
        [ws],
      );
      expect(rows.map((r) => r.d).join(), table).not.toContain("blend.");
      expect(rows.map((r) => r.d).join(), table).toContain('"metric.spend_all"');
    }
    const { rows: targets } = await c.query(
      "select metric_key from targets where workspace_id = $1",
      [ws],
    );
    expect(targets).toEqual([{ metric_key: "metric.cpo" }]);
    await expect(
      c.query(
        `insert into targets (workspace_id, id, brand_id, engagement_id, metric_key, rule, period, reads)
         values ($1, gen_random_uuid(), $2, $3, 'blend.cpo', 'reach', 'month', 'brand')`,
        [ws, brand, engagement],
      ),
    ).rejects.toThrow(/targets_metric_key_check/);

    await migrateDown(c, before.at(-1) ?? null);
    expect(await publicTables(c)).toEqual(
      expect.arrayContaining(["public.blends", "public.blend_changes"]),
    );
    const { rows: none } = await c.query("select 1 from blends where workspace_id = $1", [ws]);
    expect(none).toEqual([]);
    const { rows: kept } = await c.query("select 1 from custom_metrics where workspace_id = $1", [
      ws,
    ]);
    expect(kept).toHaveLength(7);
    await c.query(
      `insert into targets (workspace_id, id, brand_id, engagement_id, metric_key, rule, period, reads)
       values ($1, gen_random_uuid(), $2, $3, 'blend.cpo', 'reach', 'month', 'brand')`,
      [ws, brand, engagement],
    );
    await c.query("delete from workspaces where id = $1", [ws]);
    await migrateUp(c);
  });

  it("0092 drops blend offers and the record of brands moved to sources, and its down brings them back empty", async () => {
    const tables = ["public.blend_offers", "public.source_migrations"];
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0092");
    await migrateDown(c, before.at(-1) ?? null);
    expect(await publicTables(c)).toEqual(expect.arrayContaining(tables));
    const ws = "00000000-0000-4000-8000-000000000921";
    const brand = "00000000-0000-4000-8000-000000000922";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'w-0092')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    await c.query(
      `insert into blend_offers (workspace_id, id, brand_id, origin, key, blend)
       values ($1, gen_random_uuid(), $2, 'setup', 'spend', '{"key":"spend"}')`,
      [ws, brand],
    );
    await c.query(
      "insert into source_migrations (workspace_id, brand_id, summary) values ($1, $2, '{}')",
      [ws, brand],
    );

    expect(await migrateUp(c)).toContain("0092_drop_blend_offers");
    for (const t of tables) expect(await publicTables(c)).not.toContain(t);
    // A target's change log and Backcast's report history stay.
    expect(await publicTables(c)).toContain("public.target_changes");

    await migrateDown(c, before.at(-1) ?? null);
    expect(await publicTables(c)).toEqual(expect.arrayContaining(tables));
    for (const t of ["blend_offers", "source_migrations"]) {
      const { rows } = await c.query(`select 1 from ${t} where workspace_id = $1`, [ws]);
      expect(rows).toEqual([]);
      const { rows: rls } = await c.query(
        "select relrowsecurity, relforcerowsecurity from pg_class where relname = $1",
        [t],
      );
      expect(rls).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }]);
    }
    await c.query("delete from workspaces where id = $1", [ws]);
    await migrateUp(c);
  });

  it("0091 lets a custom metric and a target read several sources, and its down drops those", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0091");
    await migrateDown(c, before.at(-1) ?? null);
    const ws = "00000000-0000-4000-8000-000000000911";
    const brand = "00000000-0000-4000-8000-000000000912";
    const engagement = "00000000-0000-4000-8000-000000000913";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'w-0091')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    await c.query(
      "insert into engagements (workspace_id, id, brand_id, name) values ($1, $2, $3, 'e')",
      [ws, engagement, brand],
    );
    const definition = JSON.stringify({
      kind: "calculated",
      op: "divide",
      left: { kind: "metric", key: "spend@meta-ads" },
      right: { kind: "metric", key: "orders@shopify" },
    });
    const metric = (key: string, source: string | null) =>
      c.query(
        `insert into custom_metrics (workspace_id, id, brand_id, key, source, label, unit, direction, definition)
         values ($1, gen_random_uuid(), $2, $3, $4, 'M', 'currency', 'down', $5)`,
        [ws, brand, key, source, definition],
      );
    let n = 0;
    const target = (key: string) =>
      c.query(
        `insert into targets (workspace_id, id, brand_id, engagement_id, metric_key, rule, period, reads)
         values ($1, $2, $3, $4, $5, 'reach', 'month', 'brand')`,
        [
          ws,
          `00000000-0000-4000-8000-0000000009${String(n++).padStart(2, "0")}`,
          brand,
          engagement,
          key,
        ],
      );
    await metric("one", "meta-ads");
    await expect(metric("several", null)).rejects.toThrow(/null value/);
    await target("metric.one@meta-ads");
    await expect(target("metric.several")).rejects.toThrow(/targets_metric_key_check/);

    expect(await migrateUp(c)).toContain("0091_custom_metrics_any_sources");
    await metric("several", null);
    await target("metric.several");
    for (const key of ["metric.Several", "metric.several@", "metric."]) {
      await expect(target(key), key).rejects.toThrow(/targets_metric_key_check/);
    }

    await migrateDown(c, before.at(-1) ?? null);
    const { rows: metrics } = await c.query(
      "select key from custom_metrics where workspace_id = $1",
      [ws],
    );
    expect(metrics).toEqual([{ key: "one" }]);
    const { rows: targets } = await c.query(
      "select metric_key from targets where workspace_id = $1",
      [ws],
    );
    expect(targets).toEqual([{ metric_key: "metric.one@meta-ads" }]);
    await c.query("delete from workspaces where id = $1", [ws]);
    await migrateUp(c);
  });

  it("0090 keeps a pick's family metrics as an object, empty by default, and its down drops them", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0090");
    await migrateDown(c, before.at(-1) ?? null);
    const ws = "00000000-0000-4000-8000-000000000901";
    const conn = "00000000-0000-4000-8000-000000000902";
    const brand = "00000000-0000-4000-8000-000000000903";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'w-0090')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    await c.query(
      `insert into connections (workspace_id, id, brand_id, provider, external_account_id, name)
       values ($1, $2, $3, 'ga4', '1', 'c')`,
      [ws, conn, brand],
    );
    const pick = (key: string, extra = "", values: unknown[] = []) =>
      c.query(
        `insert into connection_field_picks (workspace_id, connection_id, pick_key, fields, key${extra ? ", family_metrics" : ""})
         values ($1, $2, $3, '[{"id":"x"}]', 'ga4.x'${extra})`,
        [ws, conn, key, ...values],
      );
    await pick("before");
    expect(await migrateUp(c)).toContain("0090_pick_family_metrics");
    const { rows } = await c.query(
      "select family_metrics from connection_field_picks where workspace_id = $1",
      [ws],
    );
    expect(rows).toEqual([{ family_metrics: {} }]);
    await pick("mapped", ", $4", [JSON.stringify({ event_count: "eventCount" })]);
    await expect(pick("listed", ", $4", [JSON.stringify(["eventCount"])])).rejects.toThrow(/check/);
    await c.query("delete from workspaces where id = $1", [ws]);

    await migrateDown(c, before.at(-1) ?? null);
    const { rows: columns } = await c.query(
      "select 1 from information_schema.columns where table_name = 'connection_field_picks' and column_name = 'family_metrics'",
    );
    expect(columns).toEqual([]);
    await migrateUp(c);
  });

  it("0087 adds picked fields and their long tables behind RLS, gone with their connection, and its down drops them", async () => {
    const tables = ["public.connection_field_picks", "wh.picked_daily", "wh.picked_record_fields"];
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0087");
    await migrateDown(c, before.at(-1) ?? null);
    for (const t of tables) expect(await publicTables(c)).not.toContain(t);
    expect(await migrateUp(c)).toContain("0087_source_fields");
    expect(await publicTables(c)).toEqual(expect.arrayContaining(tables));

    const ws = "00000000-0000-4000-8000-000000000871";
    const brand = "00000000-0000-4000-8000-000000000872";
    const connection = "00000000-0000-4000-8000-000000000873";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'w-0087')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    await c.query(
      `insert into connections (workspace_id, id, brand_id, provider, external_account_id, name)
       values ($1, $2, $3, 'ga4', 'p-0087', 'p')`,
      [ws, connection, brand],
    );
    await c.query(
      `insert into connection_field_picks (workspace_id, connection_id, pick_key, fields, key)
       values ($1, $2, 'customEvent:form_id', $3, 'ga4.custom_event.form_id')`,
      [
        ws,
        connection,
        JSON.stringify([{ id: "customEvent:form_id", kind: "dimension", family: "event" }]),
      ],
    );
    const { rows: made } = await c.query(
      "select status, overlap_metrics, cadence_hours from connection_field_picks",
    );
    expect(made).toEqual([{ status: "backfilling", overlap_metrics: [], cadence_hours: null }]);
    // A picked metric's key names its one source.
    await c.query(
      `insert into connection_field_picks (workspace_id, connection_id, pick_key, fields, key)
       values ($1, $2, 'quote', '[{}]', 'field.custom_event.quote_value@ga4')`,
      [ws, connection],
    );
    await c.query(
      "select ensure_month_partitions('wh.picked_daily'::regclass, '2026-12-01', '2026-12-31')",
    );
    await c.query(
      `insert into wh.picked_daily (workspace_id, connection_id, date, period, pick_key, dims,
         dims_key, metric, amount, source_tz, run_id)
       values ($1, $2, '2026-12-01', 'month', 'quote', '{}', repeat('a', 32), 'activeUsers', 3,
         'UTC', gen_random_uuid())`,
      [ws, connection],
    );
    await c.query(
      `insert into wh.picked_record_fields (workspace_id, connection_id, stream, record_id, field,
         text_value, run_id)
       values ($1, $2, 'orders', 'o1', 'tags', 'wholesale', gen_random_uuid())`,
      [ws, connection],
    );
    const { rows: policies } = await c.query(
      `select schemaname || '.' || tablename as t, policyname as policy from own_policies
        where tablename in ('connection_field_picks', 'picked_daily', 'picked_record_fields')
        order by 1, 2`,
    );
    expect(policies).toEqual(
      tables.flatMap((t) => [
        { t, policy: "system_all" },
        { t, policy: "workspace_isolation" },
      ]),
    );
    // Gone with their connection.
    await c.query("delete from connections where id = $1", [connection]);
    for (const t of tables) {
      expect((await c.query(`select count(*)::int as n from ${t}`)).rows).toEqual([{ n: 0 }]);
    }
    await c.query("delete from workspaces where id = $1", [ws]);

    await migrateDown(c, before.at(-1) ?? null);
    for (const t of tables) expect(await publicTables(c)).not.toContain(t);
    await migrateUp(c);
  });

  it("0086 adds custom metrics and their change log behind RLS, gone with their brand, and its down drops them", async () => {
    const tables = ["public.custom_metric_changes", "public.custom_metrics"];
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0086");
    await migrateDown(c, before.at(-1) ?? null);
    for (const t of tables) expect(await publicTables(c)).not.toContain(t);
    expect(await migrateUp(c)).toContain("0086_custom_metrics");
    expect(await publicTables(c)).toEqual(expect.arrayContaining(tables));

    const ws = "00000000-0000-4000-8000-000000000861";
    const brand = "00000000-0000-4000-8000-000000000862";
    const user = "00000000-0000-4000-8000-000000000863";
    const metric = "00000000-0000-4000-8000-000000000864";
    const definition = JSON.stringify({
      kind: "calculated",
      op: "divide",
      left: { kind: "metric", key: "key_events@ga4" },
      right: { kind: "metric", key: "sessions@ga4" },
    });
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'w-0086')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    await c.query("insert into users (id, email) values ($1, 'metric-0086@example.com')", [user]);
    await c.query(
      "insert into memberships (workspace_id, user_id, role) values ($1, $2, 'admin')",
      [ws, user],
    );
    await c.query(
      `insert into custom_metrics
         (workspace_id, id, brand_id, key, source, label, unit, direction, definition, created_by)
       values ($1, $2, $3, 'conversion_rate', 'ga4', 'Conversion rate', 'percent', 'up', $4, $5)`,
      [ws, metric, brand, definition, user],
    );
    // One per key per brand, whatever the source; the key, source, label, unit and direction keep
    // their grammar, and a definition is an object.
    for (const [key, source, label, unit, direction, def] of [
      ["conversion_rate", "meta-ads", "C", "percent", "up", definition],
      ["Rate", "ga4", "C", "percent", "up", definition],
      ["other", "GA4", "C", "percent", "up", definition],
      ["other", "ga4-", "C", "percent", "up", definition],
      ["other", "ga4", " C", "percent", "up", definition],
      ["other", "ga4", "C", "money", "up", definition],
      ["other", "ga4", "C", "percent", "sideways", definition],
      ["other", "ga4", "C", "percent", "up", "[]"],
    ]) {
      await expect(
        c.query(
          `insert into custom_metrics
             (workspace_id, id, brand_id, key, source, label, unit, direction, definition)
           values ($1, gen_random_uuid(), $2, $3, $4, $5, $6, $7, $8)`,
          [ws, brand, key, source, label, unit, direction, def],
        ),
      ).rejects.toThrow();
    }
    // A sheet's source is its connection's id; a template has no brand, one per key.
    await c.query(
      `insert into custom_metrics (workspace_id, id, brand_id, key, source, label, unit, direction, definition)
       values ($1, gen_random_uuid(), $2, 'calls_doubled', $3, 'Calls', 'count', 'up', $4)`,
      [ws, brand, "6f1c2b4e-1d2a-4f3b-9c8d-0a1b2c3d4e5f", definition],
    );
    const template = `insert into custom_metrics (workspace_id, id, brand_id, key, source, label, unit, direction, definition)
       values ($1, gen_random_uuid(), null, 'conversion_rate', 'ga4', 'C', 'percent', 'up', $2)`;
    await c.query(template, [ws, definition]);
    await expect(c.query(template, [ws, definition])).rejects.toThrow();
    // A change's detail names its own action.
    await c.query(
      `insert into custom_metric_changes (workspace_id, id, custom_metric_id, action, detail, changed_by)
       values ($1, gen_random_uuid(), $2, 'archived', '{"action":"archived"}', $3)`,
      [ws, metric, user],
    );
    await expect(
      c.query(
        `insert into custom_metric_changes (workspace_id, id, custom_metric_id, action, detail)
         values ($1, gen_random_uuid(), $2, 'restored', '{"action":"archived"}')`,
        [ws, metric],
      ),
    ).rejects.toThrow();
    // A member leaving keeps what they made, unattributed.
    await c.query("delete from memberships where workspace_id = $1", [ws]);
    const { rows: by } = await c.query(
      `select m.created_by, ch.changed_by from custom_metrics m, custom_metric_changes ch
        where m.id = $1 and ch.custom_metric_id = m.id`,
      [metric],
    );
    expect(by).toEqual([{ created_by: null, changed_by: null }]);
    // Everything of the brand goes with it; the template stays with its workspace.
    await c.query("delete from brands where id = $1", [brand]);
    expect((await c.query("select key from custom_metrics")).rows).toEqual([
      { key: "conversion_rate" },
    ]);
    expect((await c.query("select 1 from custom_metric_changes")).rows).toEqual([]);
    await c.query("delete from workspaces where id = $1", [ws]);
    for (const t of tables) expect((await c.query(`select 1 from ${t}`)).rows, t).toEqual([]);
    await c.query("delete from users where id = $1", [user]);

    await migrateDown(c, before.at(-1) ?? null);
    for (const t of tables) expect(await publicTables(c)).not.toContain(t);
    await migrateUp(c);
  });

  it("0085 adds lookup tables, their entries and change log behind RLS, gone with their brand, and its down drops them", async () => {
    const tables = ["public.lookup_changes", "public.lookup_entries", "public.lookup_tables"];
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0085");
    await migrateDown(c, before.at(-1) ?? null);
    for (const t of tables) expect(await publicTables(c)).not.toContain(t);
    expect(await migrateUp(c)).toContain("0085_lookup_tables");
    expect(await publicTables(c)).toEqual(expect.arrayContaining(tables));

    const ws = "00000000-0000-4000-8000-000000000851";
    const brand = "00000000-0000-4000-8000-000000000852";
    const user = "00000000-0000-4000-8000-000000000853";
    const lookup = "00000000-0000-4000-8000-000000000854";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'w-0085')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    await c.query("insert into users (id, email) values ($1, 'lookup-0085@example.com')", [user]);
    await c.query(
      "insert into memberships (workspace_id, user_id, role) values ($1, $2, 'admin')",
      [ws, user],
    );
    await c.query(
      `insert into lookup_tables (workspace_id, id, brand_id, key, label, source, dimension, created_by)
       values ($1, $2, $3, 'form_name', 'Form name', 'ga4', 'web.event_name', $4)`,
      [ws, lookup, brand, user],
    );
    const { rows: made } = await c.query("select fallback from lookup_tables where id = $1", [
      lookup,
    ]);
    expect(made).toEqual([{ fallback: { kind: "raw" } }]);
    // One per key per brand; the key, label, source, dimension and fallback keep their grammar.
    for (const [key, label, source, dimension, fallback] of [
      ["form_name", "F", "ga4", "web.page", '{"kind":"raw"}'],
      ["Form", "F", "ga4", "web.page", '{"kind":"raw"}'],
      ["other", " F", "ga4", "web.page", '{"kind":"raw"}'],
      ["other", "F", "GA4!", "web.page", '{"kind":"raw"}'],
      ["other", "F", "ga4", "platform", '{"kind":"raw"}'],
      ["other", "F", "ga4", "web.page", '{"kind":"blank"}'],
    ]) {
      await expect(
        c.query(
          `insert into lookup_tables (workspace_id, id, brand_id, key, label, source, dimension, fallback)
           values ($1, gen_random_uuid(), $2, $3, $4, $5, $6, $7)`,
          [ws, brand, key, label, source, dimension, fallback],
        ),
      ).rejects.toThrow();
    }
    // A generic connector's source is its connection.
    await c.query(
      `insert into lookup_tables (workspace_id, id, brand_id, key, label, source, dimension)
       values ($1, gen_random_uuid(), $2, 'sheet_names', 'S', $3, 'campaign_name')`,
      [ws, brand, `connection:${brand}`],
    );
    // Entries: each match key once, trimmed and never blank.
    await c.query(
      `insert into lookup_entries (workspace_id, lookup_table_id, key, match_key, value)
       values ($1, $2, 'Frm_1', 'frm_1', 'Contact')`,
      [ws, lookup],
    );
    for (const [key, matchKey, value] of [
      ["FRM_1", "frm_1", "Again"],
      [" frm_2", "frm_2", "x"],
      ["frm_3", "frm_3", " x"],
      ["frm_4", "frm_4", ""],
    ]) {
      await expect(
        c.query(
          `insert into lookup_entries (workspace_id, lookup_table_id, key, match_key, value)
           values ($1, $2, $3, $4, $5)`,
          [ws, lookup, key, matchKey, value],
        ),
      ).rejects.toThrow();
    }
    // A change's detail names its own action.
    await c.query(
      `insert into lookup_changes (workspace_id, id, lookup_table_id, action, detail, changed_by)
       values ($1, gen_random_uuid(), $2, 'archived', '{"action":"archived"}', $3)`,
      [ws, lookup, user],
    );
    await expect(
      c.query(
        `insert into lookup_changes (workspace_id, id, lookup_table_id, action, detail)
         values ($1, gen_random_uuid(), $2, 'restored', '{"action":"archived"}')`,
        [ws, lookup],
      ),
    ).rejects.toThrow();
    // A member leaving keeps what they made, unattributed.
    await c.query("delete from memberships where workspace_id = $1", [ws]);
    const { rows: by } = await c.query(
      `select t.created_by, ch.changed_by from lookup_tables t, lookup_changes ch
        where t.id = $1 and ch.lookup_table_id = t.id`,
      [lookup],
    );
    expect(by).toEqual([{ created_by: null, changed_by: null }]);
    // Everything goes with the brand.
    await c.query("delete from brands where id = $1", [brand]);
    for (const t of tables) expect((await c.query(`select 1 from ${t}`)).rows, t).toEqual([]);
    await c.query("delete from workspaces where id = $1", [ws]);
    await c.query("delete from users where id = $1", [user]);

    await migrateDown(c, before.at(-1) ?? null);
    for (const t of tables) expect(await publicTables(c)).not.toContain(t);
    await migrateUp(c);
  });

  it("0084 records what the move to sources changes as Backcast's, and its down drops it", async () => {
    const tables = ["public.source_migrations", "public.target_changes"];
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0084");
    await migrateDown(c, before.at(-1) ?? null);
    for (const t of tables) expect(await publicTables(c)).not.toContain(t);
    // Up to 0091 only: 0092 drops the record of brands moved (ADR 0045).
    expect(await migrateUp(c, through("0091"))).toContain("0084_source_migration");
    expect(await publicTables(c)).toEqual(expect.arrayContaining(tables));

    const ws = "00000000-0000-4000-8000-000000000841";
    const brand = "00000000-0000-4000-8000-000000000842";
    const engagement = "00000000-0000-4000-8000-000000000843";
    const target = "00000000-0000-4000-8000-000000000844";
    const user = "00000000-0000-4000-8000-000000000845";
    const report = "00000000-0000-4000-8000-000000000846";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'w-0084')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    await c.query("insert into users (id, email) values ($1, 'moved-0084@example.com')", [user]);
    await c.query(
      "insert into memberships (workspace_id, user_id, role) values ($1, $2, 'admin')",
      [ws, user],
    );
    await c.query(
      "insert into engagements (workspace_id, id, brand_id, name) values ($1, $2, $3, 'e')",
      [ws, engagement, brand],
    );
    await c.query(
      `insert into targets (workspace_id, id, brand_id, engagement_id, metric_key, rule, period, reads)
       values ($1, $2, $3, $4, 'spend@meta-ads', 'reach', 'month', 'brand')`,
      [ws, target, brand, engagement],
    );
    // A change names its own action, and Backcast's names no member.
    const change = (action: string, detail: object, by: string | null, backcast: boolean) =>
      c.query(
        `insert into target_changes (workspace_id, id, target_id, action, detail, changed_by, by_backcast)
         values ($1, gen_random_uuid(), $2, $3, $4, $5, $6)`,
        [ws, target, action, JSON.stringify(detail), by, backcast],
      );
    await change("source", { action: "source", from: "spend", to: "spend@meta-ads" }, null, true);
    await change("blend", { action: "blend", from: "spend", to: "blend.t" }, user, false);
    await expect(change("source", { action: "blend" }, null, true)).rejects.toThrow();
    await expect(change("moved", { action: "moved" }, null, true)).rejects.toThrow();
    await expect(change("source", { action: "source" }, user, true)).rejects.toThrow(
      /target_changes_by_backcast/,
    );
    // A report's entry by Backcast names no member either.
    await c.query(
      `insert into reports (workspace_id, id, brand_id, name, definition)
       values ($1, $2, $3, 'r', '{}')`,
      [ws, report, brand],
    );
    const entry = (by: string | null) =>
      c.query(
        `insert into report_versions (workspace_id, id, report_id, name, definition, saved_by, by_backcast)
         values ($1, gen_random_uuid(), $2, 'r', '{}', $3, true)`,
        [ws, report, by],
      );
    await entry(null);
    await expect(entry(user)).rejects.toThrow(/report_versions_by_backcast/);
    // An offer may say what it replaces and what it was; a brand is migrated once.
    await c.query(
      `insert into blend_offers (workspace_id, id, brand_id, origin, key, blend, replaces, previous)
       values ($1, gen_random_uuid(), $2, 'migration', 't', $3, $4, $5)`,
      [
        ws,
        brand,
        JSON.stringify({ key: "t" }),
        JSON.stringify({ metric: "spend", revenue_scope: "whole_store" }),
        JSON.stringify({ from: "2026-11-01", to: "2026-11-30", value: "1", currency: "USD" }),
      ],
    );
    await c.query(
      "insert into source_migrations (workspace_id, brand_id, summary) values ($1, $2, '{}')",
      [ws, brand],
    );
    await expect(
      c.query(
        "insert into source_migrations (workspace_id, brand_id, summary) values ($1, $2, '{}')",
        [ws, brand],
      ),
    ).rejects.toThrow(/source_migrations_pkey/);
    // A member leaving keeps their change, unattributed; the brand going takes everything.
    await c.query("delete from memberships where workspace_id = $1", [ws]);
    const { rows: kept } = await c.query(
      "select changed_by from target_changes where workspace_id = $1 order by changed_by nulls first",
      [ws],
    );
    expect(kept).toEqual([{ changed_by: null }, { changed_by: null }]);
    await c.query("delete from brands where id = $1", [brand]);
    for (const t of ["target_changes", "source_migrations"]) {
      const { rows } = await c.query(`select 1 from ${t} where workspace_id = $1`, [ws]);
      expect(rows).toEqual([]);
    }

    await migrateDown(c, before.at(-1) ?? null);
    for (const t of tables) expect(await publicTables(c)).not.toContain(t);
    const { rows: columns } = await c.query(
      `select column_name from information_schema.columns
       where table_name in ('blend_offers', 'report_versions')
         and column_name in ('replaces', 'previous', 'by_backcast')`,
    );
    expect(columns).toEqual([]);
    await c.query("delete from workspaces where id = $1", [ws]);
    await migrateUp(c);
  });

  it("0081 adds hidden connectors behind RLS, gone with their workspace, and its down drops them", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0081");
    await migrateDown(c, before.at(-1) ?? null);
    expect(await publicTables(c)).not.toContain("public.hidden_connectors");
    expect(await migrateUp(c)).toContain("0081_hidden_connectors");
    expect(await publicTables(c)).toContain("public.hidden_connectors");
    const ws = "00000000-0000-4000-8000-000000000081";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'w-0081')", [ws]);
    await c.query("insert into hidden_connectors (workspace_id, provider) values ($1, 'hubspot')", [
      ws,
    ]);
    // Once per connector, and only an id.
    await expect(
      c.query("insert into hidden_connectors (workspace_id, provider) values ($1, 'hubspot')", [
        ws,
      ]),
    ).rejects.toThrow(/hidden_connectors_pkey/);
    await expect(
      c.query("insert into hidden_connectors (workspace_id, provider) values ($1, 'Hub Spot')", [
        ws,
      ]),
    ).rejects.toThrow(/hidden_connectors_provider_check/);
    await c.query("delete from workspaces where id = $1", [ws]);
    const { rows } = await c.query("select 1 from hidden_connectors");
    expect(rows).toEqual([]);

    await migrateDown(c, before.at(-1) ?? null);
    expect(await publicTables(c)).not.toContain("public.hidden_connectors");
    await migrateUp(c);
  });

  it("0073 adds each person's sign-up source, null for everyone already here, and its down drops it", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0073");
    await migrateDown(c, before.at(-1) ?? null);
    const existing = "00000000-0000-4000-8000-000000000073";
    const later = "00000000-0000-4000-8000-000000000074";
    await c.query("insert into users (id, email) values ($1, 'm0073@example.com')", [existing]);
    expect(await migrateUp(c)).toContain("0073_signup_source");
    const source = async (id: string) =>
      (
        await c.query<{ source: unknown }>(
          "select signup_source as source from users where id = $1",
          [id],
        )
      ).rows[0]?.source;
    expect(await source(existing)).toBeNull();
    await c.query(
      `insert into users (id, email, signup_source) values ($1, 'm0074@example.com', '{"utm_source":"x"}')`,
      [later],
    );
    expect(await source(later)).toEqual({ utm_source: "x" });
    // An object or nothing: never a bare string, number or list.
    await expect(
      c.query(`update users set signup_source = '"x"' where id = $1`, [later]),
    ).rejects.toThrow(/users_signup_source_object/);

    await migrateDown(c, before.at(-1) ?? null);
    const { rows: columns } = await c.query(
      "select 1 from information_schema.columns where table_name = 'users' and column_name = 'signup_source'",
    );
    expect(columns).toEqual([]);
    const { rows: kept } = await c.query(
      "select email from users where id = any($1) order by email",
      [[existing, later]],
    );
    expect(kept).toEqual([{ email: "m0073@example.com" }, { email: "m0074@example.com" }]);
    await c.query("delete from users where id = any($1)", [[existing, later]]);
    await migrateUp(c);
  });

  it("0055 marks everyone already here as past the walkthrough, and its down drops it", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0055");
    await migrateDown(c, before.at(-1) ?? null);
    const existing = "00000000-0000-4000-8000-000000000055";
    const later = "00000000-0000-4000-8000-000000000056";
    await c.query("insert into users (id, email) values ($1, 'm0055@example.com')", [existing]);
    expect(await migrateUp(c)).toContain("0055_walkthrough");
    const seen = async (id: string) =>
      (
        await c.query<{ at: Date | null }>(
          "select walkthrough_seen_at as at from users where id = $1",
          [id],
        )
      ).rows[0]?.at;
    // Someone with an account before it: seen. Someone who signs up after: not yet.
    expect(await seen(existing)).toBeInstanceOf(Date);
    await c.query("insert into users (id, email) values ($1, 'm0056@example.com')", [later]);
    expect(await seen(later)).toBeNull();

    await migrateDown(c, before.at(-1) ?? null);
    const { rows: columns } = await c.query(
      "select 1 from information_schema.columns where table_name = 'users' and column_name = 'walkthrough_seen_at'",
    );
    expect(columns).toEqual([]);
    const { rows: kept } = await c.query("select email from users where id = $1", [existing]);
    expect(kept).toEqual([{ email: "m0055@example.com" }]);
    await c.query("delete from users where id = any($1)", [[existing, later]]);
    await migrateUp(c);
  });

  it("0037 takes TikTok and LinkedIn apps, and its down removes them", async () => {
    const ws = "00000000-0000-4000-8000-000000000037";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0037')", [ws]);
    const add = (kind: string, clientId: string) =>
      c.query(
        `insert into platform_apps (workspace_id, id, kind, label, client_id, sealed)
         values ($1, gen_random_uuid(), $2, 'app', $3, 'tv1.1.sealed')`,
        [ws, kind, clientId],
      );
    await add("tiktok", "7000000000000000001");
    await add("linkedin", "86client");
    await add("meta", "1234");
    await expect(add("not-a-platform", "x")).rejects.toThrow(/platform_apps_kind_check/);
    const migration = loadMigrations().find((m) => m.id === "0037_tiktok_linkedin_apps");
    if (!migration) throw new Error("0037_tiktok_linkedin_apps is missing");
    await c.query(migration.down);
    const kinds = async () =>
      (
        await c.query<{ kind: string }>(
          "select kind from platform_apps where workspace_id = $1 order by kind",
          [ws],
        )
      ).rows.map((r) => r.kind);
    expect(await kinds()).toEqual(["meta"]);
    await expect(add("tiktok", "7000000000000000002")).rejects.toThrow(/platform_apps_kind_check/);
    await c.query(migration.up);
    await add("tiktok", "7000000000000000002");
    expect(await kinds()).toEqual(["meta", "tiktok"]);
    await c.query("delete from workspaces where id = $1", [ws]);
  });

  it("0038 adds ad engagement counts, fills them from raw, and its down drops them", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0038");
    await migrateDown(c, before.at(-1) ?? null);
    const ws = "00000000-0000-4000-8000-000000000038";
    const brand = "00000000-0000-4000-8000-000000000138";
    const conn = {
      tiktok: "00000000-0000-4000-8000-000000000238",
      linkedin: "00000000-0000-4000-8000-000000000338",
      meta: "00000000-0000-4000-8000-000000000438",
    };
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'w-0038')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $2, 'b', 'UTC', 'USD')`,
      [ws, brand],
    );
    for (const [provider, id] of [
      ["tiktok-ads", conn.tiktok],
      ["linkedin-ads", conn.linkedin],
      ["meta-ads", conn.meta],
    ] as const) {
      await c.query(
        `insert into connections (workspace_id, id, brand_id, provider, external_account_id, name)
         values ($1, $2, $3, $4, $5, 'c')`,
        [ws, id, brand, provider, id],
      );
    }
    for (const table of ["wh.ad_campaign_daily", "raw.records"]) {
      await c.query(
        `select ensure_month_partitions('${table}'::regclass, '2026-03-01', '2026-03-31')`,
      );
    }
    const run = "00000000-0000-4000-8000-000000000538";
    for (const id of Object.values(conn)) {
      await c.query(
        `insert into wh.ad_campaign_daily (workspace_id, connection_id, date, campaign_id, source_tz,
           currency, impressions, clicks, spend, run_id)
         values ($1, $2, '2026-03-02', 'c1', 'UTC', 'USD', 100, 5, 10, $3)`,
        [ws, id, run],
      );
    }
    const land = (id: string, payload: object) =>
      c.query(
        `insert into raw.records (workspace_id, connection_id, stream, date, row_key, payload, run_id)
         values ($1, $2, 'campaign_report_daily', '2026-03-02', '["c1"]', $3, $4)`,
        [ws, id, JSON.stringify({ date: "2026-03-02", campaignId: "c1", ...payload }), run],
      );
    await land(conn.tiktok, { videoPlays: 70, likes: 7, comments: 2, shares: 1, follows: 3 });
    await land(conn.linkedin, {
      videoViews: 40,
      likes: 4,
      comments: 0,
      shares: 2,
      follows: 1,
      engagements: 30,
    });
    await land(conn.meta, { likes: 99 });

    expect(await migrateUp(c)).toContain("0038_ad_engagement");
    const { rows } = await c.query(
      `select connection_id, video_views, likes, comments, shares, follows, engagements
       from wh.ad_campaign_daily where workspace_id = $1 order by connection_id`,
      [ws],
    );
    expect(rows).toEqual([
      // TikTok has no engagement total: null, not a sum.
      {
        connection_id: conn.tiktok,
        video_views: "70",
        likes: "7",
        comments: "2",
        shares: "1",
        follows: "3",
        engagements: null,
      },
      {
        connection_id: conn.linkedin,
        video_views: "40",
        likes: "4",
        comments: "0",
        shares: "2",
        follows: "1",
        engagements: "30",
      },
      // Meta's rows aren't read: its mapping doesn't fill the counts.
      {
        connection_id: conn.meta,
        video_views: null,
        likes: null,
        comments: null,
        shares: null,
        follows: null,
        engagements: null,
      },
    ]);
    await expect(
      c.query("update wh.ad_campaign_daily set likes = -1 where workspace_id = $1", [ws]),
    ).rejects.toThrow(/check/);

    await migrateDown(c, before.at(-1) ?? null);
    const { rows: columns } = await c.query(
      `select column_name from information_schema.columns
       where table_schema = 'wh' and table_name = 'ad_campaign_daily'
         and column_name in ('video_views', 'likes', 'engagements')`,
    );
    expect(columns).toEqual([]);
    await c.query("delete from workspaces where id = $1", [ws]);
    await migrateUp(c);
  });

  it("0030 adds connection alerts, on for every member, and its down takes them away", async () => {
    const before = loadMigrations()
      .map((m) => m.id)
      .filter((id) => id < "0030");
    await migrateDown(c, before.at(-1) ?? null);
    const ws = "00000000-0000-4000-8000-000000000030";
    const user = "00000000-0000-4000-8000-000000000031";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'w-0030')", [ws]);
    await c.query("insert into users (id, email) values ($1, 'm0030@example.com')", [user]);
    await c.query(
      "insert into memberships (workspace_id, user_id, role) values ($1, $2, 'admin')",
      [ws, user],
    );
    expect(await migrateUp(c)).toContain("0030_connection_alerts");
    const { rows } = await c.query<{ connection_alerts: boolean }>(
      "select connection_alerts from memberships where user_id = $1",
      [user],
    );
    expect(rows).toEqual([{ connection_alerts: true }]);

    await migrateDown(c, before.at(-1) ?? null);
    expect(await publicTables(c)).not.toContain("public.connection_alerts");
    const { rows: columns } = await c.query(
      "select 1 from information_schema.columns where table_name = 'memberships' and column_name = 'connection_alerts'",
    );
    expect(columns).toEqual([]);
    await c.query("delete from workspaces where id = $1", [ws]);
    await c.query("delete from users where id = $1", [user]);
    await migrateUp(c);
  });

  it("0056 marks one Dashboard per brand at most, and its down unmarks it", async () => {
    const ws = "00000000-0000-4000-8000-000000000561";
    const brand = "00000000-0000-4000-8000-000000000562";
    const other = "00000000-0000-4000-8000-000000000563";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0056')", [ws]);
    for (const b of [brand, other]) {
      await c.query(
        `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
         values ($1, $2, 'b', 'UTC', 'USD')`,
        [ws, b],
      );
    }
    const report = (b: string, dashboard: boolean) =>
      c.query(
        `insert into reports (workspace_id, id, brand_id, name, definition, dashboard)
         values ($1, gen_random_uuid(), $2, 'r', '{}'::jsonb, $3)`,
        [ws, b, dashboard],
      );
    await report(brand, true);
    await report(brand, false);
    await report(brand, false);
    // Each brand has its own; a second one for the same brand is refused.
    await report(other, true);
    await expect(report(brand, true)).rejects.toThrow(/reports_one_dashboard/);
    const migration = loadMigrations().find((m) => m.id === "0056_dashboard");
    if (!migration) throw new Error("0056_dashboard is missing");
    await c.query(migration.down);
    const { rows } = await c.query<{ n: string }>(
      "select count(*) as n from reports where workspace_id = $1",
      [ws],
    );
    expect(rows).toEqual([{ n: "4" }]);
    await expect(report(brand, true)).rejects.toThrow(/column "dashboard"/);
    await c.query(migration.up);
    const { rows: after } = await c.query<{ dashboard: boolean }>(
      "select distinct dashboard from reports where workspace_id = $1",
      [ws],
    );
    expect(after).toEqual([{ dashboard: false }]);
    await c.query("delete from workspaces where id = $1", [ws]);
  });

  it("0057 adds a brand's theme and logo, deletes the logo with its brand, and reverts", async () => {
    const ws = "00000000-0000-4000-8000-000000000571";
    const brand = "00000000-0000-4000-8000-000000000572";
    await c.query("insert into workspaces (id, name, slug) values ($1, 'w', 'm0057')", [ws]);
    await c.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency,
         accent_color, logo_background)
       values ($1, $2, 'b', 'UTC', 'USD', '#3b3f8f', null)`,
      [ws, brand],
    );
    // Only six-digit lowercase hex reaches the page's CSS.
    for (const bad of ["#3B3F8F", "#abc", "red", "#3b3f8f;}body{x:y"]) {
      await expect(
        c.query("update brands set accent_color = $1 where id = $2", [bad, brand]),
      ).rejects.toThrow(/brands_accent_color_check/);
    }
    const logo = (type: string, size: number) =>
      c.query(
        `insert into brand_logos (workspace_id, brand_id, content_type, bytes, sha256, width, height)
         values ($1, $2, $3, $4, $5, 64, 64)
         on conflict (workspace_id, brand_id) do update set bytes = excluded.bytes`,
        [ws, brand, type, Buffer.alloc(size, 1), "a".repeat(64)],
      );
    await expect(logo("image/svg+xml", 10)).rejects.toThrow(/content_type_check/);
    await expect(logo("image/png", 524_289)).rejects.toThrow(/bytes_check/);
    await logo("image/png", 524_288);

    await c.query("delete from brands where id = $1", [brand]);
    const { rows } = await c.query("select 1 from brand_logos where workspace_id = $1", [ws]);
    expect(rows).toEqual([]);

    const migration = loadMigrations().find((m) => m.id === "0057_brand_theme");
    if (!migration) throw new Error("0057_brand_theme is missing");
    await c.query(migration.down);
    expect(await publicTables(c)).not.toContain("public.brand_logos");
    const { rows: columns } = await c.query(
      `select column_name from information_schema.columns
       where table_name = 'brands' and column_name in ('accent_color', 'logo_background')`,
    );
    expect(columns).toEqual([]);
    await c.query(migration.up);
    await c.query("delete from workspaces where id = $1", [ws]);
  });

  it("matches the Drizzle schema: same tables, columns, types and nullability", async () => {
    const tables = Object.values(allTables) as PgTable[];
    expect(await publicTables(c)).toEqual(tables.map(qualified).sort());

    for (const table of tables) {
      const config = getTableConfig(table);
      const { rows } = await c.query<{ name: string; type: string; not_null: boolean }>(
        `select attname as name, format_type(atttypid, atttypmod) as type, attnotnull as not_null
         from pg_attribute
         where attrelid = $1::regclass and attnum > 0 and not attisdropped
         order by attname`,
        [qualified(table)],
      );
      const expected = config.columns
        .map((col) => ({
          name: col.name,
          // Postgres writes numeric(20,6) where Drizzle writes numeric(20, 6).
          type: col
            .getSQLType()
            .replace(/^char\(/, "character(")
            .replaceAll(", ", ","),
          not_null: col.notNull,
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
      // Sorted the same way on both sides: the database's collation and localeCompare can order
      // `_1_3` and `_11_20` differently.
      const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
      expect([...rows].sort(byName), config.name).toEqual(expected);
    }
  });

  it("enables and forces row level security on every table", async () => {
    const { rows } = await c.query<{ name: string; rls: boolean; forced: boolean }>(
      `select relname as name, relrowsecurity as rls, relforcerowsecurity as forced
       from pg_class
       where relnamespace = any(select oid from pg_namespace where nspname = any($1))
         and relkind in ('r', 'p') and relname <> 'schema_migrations'`,
      [SCHEMAS],
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r, r.name).toMatchObject({ rls: true, forced: true });
  });

  it("gives every RLS table a system_all policy for backcast_system, and opens none to everyone", async () => {
    const { rows } = await c.query<{
      name: string;
      policy: string;
      roles: string[];
      permissive: boolean;
      cmd: string;
      using: string | null;
      check: string | null;
    }>(
      `select c.oid::regclass::text as name, p.polname as policy,
         array(select coalesce(r.rolname::text, 'public') from unnest(p.polroles) u(oid)
               left join pg_roles r on r.oid = u.oid order by 1) as roles,
         p.polpermissive as permissive, p.polcmd::text as cmd,
         pg_get_expr(p.polqual, p.polrelid) as using,
         pg_get_expr(p.polwithcheck, p.polrelid) as check
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
       left join pg_policy p on p.polrelid = c.oid
       where n.nspname = any($1) and c.relkind in ('r', 'p') and c.relrowsecurity
         and not c.relispartition`,
      [SCHEMAS],
    );
    const tables = [...new Set(rows.map((r) => r.name))];
    expect(tables.length).toBeGreaterThan(30);
    for (const table of tables) {
      const system = rows.filter((r) => r.name === table && r.policy === "system_all");
      expect(system, table).toEqual([
        {
          name: table,
          policy: "system_all",
          roles: ["backcast_system"],
          permissive: true,
          cmd: "*",
          using: "true",
          check: "true",
        },
      ]);
    }
    // A policy that lets every row through, for anyone but the system role, would undo isolation.
    // The one exception is exchange rates: the same for everyone, and read-only to the app.
    const open = rows.filter(
      (r) => r.policy !== "system_all" && (r.using === "true" || r.check === "true"),
    );
    expect(open.map((r) => [r.name, r.policy, r.cmd])).toEqual([
      ["wh.fx_rates", "reference_read", "r"],
    ]);
  });
});
