// POST /v1/query end to end against a real database: keys, scope, validation, and the answer in
// the wire format. Every error is an ApiError with a stable code.
import { randomUUID } from "node:crypto";
import { ApiError, QueryResponse } from "@backcast/core";
import {
  adCampaignDaily,
  brands,
  connect,
  connections,
  createApiKey,
  engagements,
  queryLogs,
  revokeApiKey,
  systemDatabase,
  targets,
  targetVersions,
  workspaces,
  type Connection,
  type ScopedTx,
  type SystemDatabase,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handleQuery, MAX_BODY_BYTES } from "../lib/query-api.ts";

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const other = randomUUID(); // a second brand in A
const brandB = randomUUID();
const now = () => new Date("2026-04-10T12:00:00Z");

describe.runIf(adminUrl)("POST /v1/query", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let system: SystemDatabase;
  const keys = { all: "", scoped: "", revoked: "", b: "", team: "", scopedInternal: "" };
  const errors: unknown[] = [];

  const call = (body: unknown, opts: { key?: string | null; type?: string; raw?: string } = {}) => {
    const headers: Record<string, string> = { "content-type": opts.type ?? "application/json" };
    const key = opts.key === undefined ? keys.all : opts.key;
    if (key !== null) headers.authorization = `Bearer ${key}`;
    return handleQuery(
      new Request("http://localhost/v1/query", {
        method: "POST",
        headers,
        body: opts.raw ?? JSON.stringify(body),
      }),
      { db: conn, system, now, report: (e) => errors.push(e), defer },
    );
  };
  /** Log writes deferred past the answer, as Next's `after` would run them. */
  const pending: Promise<void>[] = [];
  const defer = (task: () => Promise<void>) => void pending.push(task());
  const query = (over: Record<string, unknown> = {}) => ({
    brand_id: brand,
    metrics: ["spend@google-ads"],
    from: "2026-03-01",
    to: "2026-03-31",
    granularity: "total",
    ...over,
  });
  const errorOf = async (res: Response) => ApiError.parse(await res.json()).error;
  /** Workspace A's query log, oldest first. */
  const logs = async () => {
    await Promise.all(pending.splice(0));
    return conn.tenant.withWorkspace(A, (tx) => tx.select().from(queryLogs));
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_query_api");
    conn = connect(db.appUrl, { max: 2 });
    system = systemDatabase(db.systemUrl);
    const connection = randomUUID();
    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    await admin.query(
      "select ensure_month_partitions('wh.ad_campaign_daily'::regclass, '2026-03-01', '2026-03-31')",
    );
    await admin.end();
    await conn.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "a", slug: "a" });
      for (const id of [brand, other]) {
        await tx.insert(brands).values({
          workspaceId: A,
          id,
          name: "brand",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
      }
      await tx.insert(connections).values({
        workspaceId: A,
        id: connection,
        brandId: brand,
        provider: "google-ads",
        externalAccountId: "1",
        name: "Google",
      });
      await tx.insert(adCampaignDaily).values({
        workspaceId: A,
        connectionId: connection,
        date: "2026-03-10",
        campaignId: "c1",
        sourceTz: "UTC",
        currency: "USD",
        impressions: 1000,
        clicks: 10,
        spend: "100.50",
        runId: randomUUID(),
      });
      keys.all = (await createApiKey(tx, A, { name: "all", brandId: null })).token;
      keys.scoped = (await createApiKey(tx, A, { name: "one", brandId: brand })).token;
      keys.team = (
        await createApiKey(tx, A, { name: "team", brandId: null, targetVisibility: "internal" })
      ).token;
      // A row that says internal on a brand-scoped key, as an old or hand-edited row might.
      const portal = await createApiKey(tx, A, { name: "portal", brandId: brand });
      keys.scopedInternal = portal.token;
      const owner = new pg.Client({ connectionString: db.url });
      await owner.connect();
      await owner.query("update api_keys set target_visibility = 'internal' where key_id = $1", [
        portal.keyId,
      ]);
      await owner.end();
      // One shared target and one internal, on an engagement running through March.
      const spring = randomUUID();
      await tx.insert(engagements).values({
        workspaceId: A,
        id: spring,
        brandId: brand,
        name: "Spring",
        startsOn: "2026-03-01",
      });
      for (const [metricKey, visibility] of [
        ["spend@google-ads", "shared"],
        ["ctr@google-ads", "internal"],
      ] as const) {
        const id = randomUUID();
        await tx.insert(targets).values({
          workspaceId: A,
          id,
          brandId: brand,
          engagementId: spring,
          reads: "brand",
          metricKey,
          rule: "reach",
          period: "month",
          visibility,
        });
        await tx
          .insert(targetVersions)
          .values({ workspaceId: A, targetId: id, validFrom: "2026-03-01", value: "1" });
      }
      const revoked = await createApiKey(tx, A, { name: "old", brandId: null });
      keys.revoked = revoked.token;
      await revokeApiKey(tx, A, revoked.keyId);
    });
    await conn.tenant.withWorkspace(B, async (tx) => {
      await tx.insert(workspaces).values({ id: B, name: "b", slug: "b" });
      await tx.insert(brands).values({
        workspaceId: B,
        id: brandB,
        name: "brand",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      });
      keys.b = (await createApiKey(tx, B, { name: "b", brandId: null })).token;
    });
  }, 120_000);

  afterAll(async () => {
    await system?.close();
    await conn?.close();
    await db?.drop();
  });

  it("answers a valid query in the wire format, never cached", async () => {
    const res = await call(query({ compare: "previous_year" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = QueryResponse.parse(await res.json());
    expect(body.rows).toEqual([
      { from: "2026-03-01", to: "2026-03-31", values: { "spend@google-ads": "100.5" } },
    ]);
    expect(body.meta).toMatchObject({ currency: "USD", complete_through: "2026-03-31" });
    expect(body.compare_rows).toHaveLength(1);
  });

  it("returns only the targets a key was made to see", async () => {
    const ask = async (key: string) => {
      const res = await call(
        query({ metrics: ["spend@google-ads", "ctr@google-ads"], targets: true }),
        { key },
      );
      expect(res.status).toBe(200);
      return QueryResponse.parse(await res.json()).targets?.map((t) => [t.metric, t.visibility]);
    };
    // Keys see shared targets only by default: an internal target never reaches one.
    expect(await ask(keys.all)).toEqual([["spend@google-ads", "shared"]]);
    // A key for one brand never gets internal targets, whatever its row says.
    expect(await ask(keys.scopedInternal)).toEqual([["spend@google-ads", "shared"]]);
    expect(await ask(keys.team)).toEqual([
      ["ctr@google-ads", "internal"],
      ["spend@google-ads", "shared"],
    ]);
  });

  it("turns away a missing, malformed, unknown or revoked key the same way", async () => {
    for (const key of [null, "", "nonsense", keys.revoked, keys.all.slice(0, -1) + "x"]) {
      const res = await call(query(), { key });
      expect(res.status, String(key)).toBe(401);
      expect(res.headers.get("www-authenticate")).toMatch(/^Bearer/);
      expect((await errorOf(res)).code).toBe("unauthorized");
    }
  });

  it("keeps a brand-scoped key to its brand, whatever the id's case", async () => {
    expect((await call(query(), { key: keys.scoped })).status).toBe(200);
    const upper = await call(query({ brand_id: brand.toUpperCase() }), { key: keys.scoped });
    expect(upper.status).toBe(200);
    const res = await call(query({ brand_id: other }), { key: keys.scoped });
    expect(res.status).toBe(403);
    expect((await errorOf(res)).code).toBe("forbidden");
  });

  it("never answers for another workspace's brand", async () => {
    const res = await call(query(), { key: keys.b });
    expect(res.status).toBe(404);
    expect((await errorOf(res)).code).toBe("not_found");
    // Nor does A's key see B's brand.
    expect((await call(query({ brand_id: brandB }))).status).toBe(404);
  });

  it("says which fields fail the schema", async () => {
    const res = await call(query({ granularity: "quarter", metrics: [] }));
    expect(res.status).toBe(400);
    const error = await errorOf(res);
    expect(error.code).toBe("invalid_request");
    expect(error.issues?.map((i) => i.path).sort()).toEqual(["granularity", "metrics"]);
  });

  it("refuses a metric without its source, naming the sources the brand has (ADR 0042)", async () => {
    const res = await call(query({ metrics: ["spend", "cost_per_lead"] }));
    expect(res.status).toBe(400);
    const error = await errorOf(res);
    expect(error.code).toBe("source_required");
    expect(error.sources).toEqual({ spend: ["spend@google-ads"], cost_per_lead: [] });
    expect(error.message).toMatch(/spend as spend@google-ads/);
    // The log says why, as for any refusal.
    expect((await logs()).some((l) => l.errorCode === "source_required")).toBe(true);
  });

  it("refuses an unknown metric, bad JSON, the wrong type and an oversized body", async () => {
    const unknown = await call(query({ metrics: ["not_a_metric"] }));
    expect([unknown.status, (await errorOf(unknown)).code]).toEqual([400, "invalid_request"]);
    const bad = await call(null, { raw: "{" });
    expect([bad.status, (await errorOf(bad)).code]).toEqual([400, "invalid_request"]);
    for (const type of ["application/x-www-form-urlencoded", "application/json-seq"]) {
      const res = await call(query(), { type });
      expect([res.status, (await errorOf(res)).code], type).toEqual([
        415,
        "unsupported_media_type",
      ]);
    }
    expect((await call(query(), { type: "application/json; charset=utf-8" })).status).toBe(200);
    const big = await call(null, { raw: `{"x":"${"a".repeat(MAX_BODY_BYTES)}"}` });
    expect([big.status, (await errorOf(big)).code]).toEqual([413, "payload_too_large"]);
  });

  it("answers a body that breaks mid-read with an ApiError", async () => {
    const broken = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new Error("brand went away"));
      },
    });
    const res = await handleQuery(
      new Request("http://localhost/v1/query", {
        method: "POST",
        headers: { authorization: `Bearer ${keys.all}`, "content-type": "application/json" },
        body: broken,
        duplex: "half",
      } as RequestInit),
      { db: conn, system, now, defer },
    );
    expect([res.status, (await errorOf(res)).code]).toEqual([400, "invalid_request"]);
  });

  it("logs each query's field names, outcome and timing, never its values", async () => {
    const before = new Set((await logs()).map((l) => l.id));
    await call(
      query({ metrics: ["spend@google-ads", "clicks@google-ads"], compare: "previous_period" }),
    );
    await call(query({ metrics: ["nonsense!"] }));
    await call(query({ brand_id: other }), { key: keys.scoped });
    // Matched by outcome, not order: rows made in the same millisecond have no order.
    const added = (await logs()).filter((l) => !before.has(l.id));
    const by = (status: number) => added.find((l) => l.status === status);
    expect(added.map((l) => [l.status, l.errorCode]).sort()).toEqual([
      [200, null],
      [400, "invalid_request"],
      [403, "forbidden"],
    ]);
    expect(by(200)).toMatchObject({
      brandId: brand,
      metrics: ["spend@google-ads", "clicks@google-ads"],
      options: ["compare"],
      granularity: "total",
      days: 31,
      rowCount: 1,
    });
    expect(by(200)?.durationMs).toBeGreaterThanOrEqual(0);
    // A body that failed the schema logs no field names from it.
    expect(by(400)).toMatchObject({ metrics: [], brandId: null });
    // Nothing logged carries a value from the answer.
    expect(JSON.stringify(added)).not.toContain("100.5");
  });

  it("answers even when the log can't be written", async () => {
    let calls = 0;
    const flaky = {
      ...conn,
      tenant: {
        ...conn.tenant,
        withWorkspace: <T>(ws: string, fn: (tx: ScopedTx) => Promise<T>): Promise<T> =>
          calls++ === 0
            ? conn.tenant.withWorkspace(ws, fn)
            : Promise.reject(new Error("log table is gone")),
      },
    } as Connection;
    const seen: unknown[] = [];
    const res = await handleQuery(
      new Request("http://localhost/v1/query", {
        method: "POST",
        headers: { authorization: `Bearer ${keys.all}`, "content-type": "application/json" },
        body: JSON.stringify(query()),
      }),
      { db: flaky, system, now, report: (e) => seen.push(e), defer },
    );
    expect(res.status).toBe(200);
    await Promise.all(pending.splice(0));
    expect(seen).toHaveLength(1);
  });

  it("hides unexpected failures behind a plain 500", async () => {
    const res = await handleQuery(
      new Request("http://localhost/v1/query", {
        method: "POST",
        headers: { authorization: `Bearer ${keys.all}`, "content-type": "application/json" },
        body: JSON.stringify(query()),
      }),
      {
        db: conn,
        system: {
          authenticateApiKey: () => Promise.reject(new Error("connection refused at 10.0.0.5")),
        },
        report: (e) => errors.push(e),
        defer,
      },
    );
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toMatch(/10\.0\.0\.5/);
    expect(errors.length).toBeGreaterThan(0);
  });
});
