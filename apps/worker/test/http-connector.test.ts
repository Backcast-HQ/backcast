// An HTTP request connection synced end to end (ADR 0027): the worker reads a made-up JSON API
// through the real connector, the rows land in wh.custom_daily under the keys the field labels
// make, and the semantic layer reads them back as custom metrics, for its own workspace only.
import { randomBytes, randomUUID } from "node:crypto";
import { createLogger } from "@backcast/core";
import {
  brands,
  connect,
  connections,
  customDaily,
  envMasterKeyring,
  linkLogin,
  saveLogin,
  Vault,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { QueryError, queryMetrics } from "@backcast/semantic";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectors } from "../src/connectors.ts";
import { syncConnection, type SyncDeps } from "../src/sync.ts";

const A = randomUUID();
const B = randomUUID();
const brand = { [A]: randomUUID(), [B]: randomUUID() };
const connection = { [A]: randomUUID(), [B]: randomUUID() };
const API = "https://api.example.com";
const TOKEN = "fixture-token-0001";
const NOW = "2026-12-08T15:00:00.000Z";

/** Two campaigns a day, spend from the date, behind a bearer token, five records a page. */
const fakeApi = async (req: Request): Promise<Response> => {
  const url = new URL(req.url);
  if (url.origin !== API || req.headers.get("authorization") !== `Bearer ${TOKEN}`) {
    return new Response("{}", { status: 401 });
  }
  const from = url.searchParams.get("start") ?? "";
  const to = url.searchParams.get("end") ?? "";
  const rows: unknown[] = [];
  for (
    let d = new Date(`${from}T00:00:00Z`);
    d <= new Date(`${to}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1)
  ) {
    const day = d.toISOString().slice(0, 10);
    rows.push({ day, campaign: "Spring Radio", stats: { cost: 10.1, calls: 2 } });
    rows.push({ day, campaign: "Print Insert", stats: { cost: 0.2, calls: 1 } });
  }
  const page = Number(url.searchParams.get("page") ?? "1");
  return new Response(JSON.stringify({ data: rows.slice((page - 1) * 5, page * 5) }), {
    headers: { "Content-Type": "application/json" },
  });
};

const config = {
  method: "GET",
  url: `${API}/v1/report`,
  headers: [{ name: "Authorization", value: "Bearer {{secret.token}}" }],
  query: [
    { name: "start", value: "{{start}}" },
    { name: "end", value: "{{end}}" },
  ],
  body: { type: "none" },
  dateFormat: "YYYY-MM-DD",
  endExclusive: false,
  daysPerRequest: 31,
  pagination: { mode: "page", param: "page", first: 1 },
  recordsPath: "data",
  pauseSeconds: 0,
  dateColumn: "day",
  dimensions: ["campaign"],
  measures: ["stats.cost", "stats.calls"],
  labels: { campaign: "Campaign", "stats.cost": "Spend", "stats.calls": "Calls" },
  timeZone: "America/Denver",
};

describe.runIf(adminUrl)("an HTTP request connection", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let deps: SyncDeps;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_worker_http_connector");
    conn = connect(db.appUrl, { max: 4 });
    const vault = new Vault(
      envMasterKeyring({ BACKCAST_MASTER_KEY: randomBytes(32).toString("base64") }),
    );
    deps = {
      db: conn,
      vault,
      connectors,
      log: createLogger({ level: "error", write: () => {} }),
      http: fakeApi,
      now: () => NOW,
      sleep: () => Promise.resolve(),
    };
    for (const ws of [A, B]) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx
          .insert(workspaces)
          .values({ id: ws, name: ws.slice(0, 8), slug: `w${ws.slice(0, 8)}` });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand[ws] ?? "",
          name: "brand",
          reportingTimeZone: "America/Denver",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: connection[ws] ?? "",
          brandId: brand[ws] ?? "",
          provider: "http",
          externalAccountId: `api.example.com/v1/report#${ws.slice(0, 8)}`,
          name: "api.example.com/v1/report",
          config,
          accountTimeZone: "America/Denver",
        });
        const loginId = await saveLogin(tx, vault, ws, {
          provider: "http",
          label: "HTTP API at api.example.com",
          identityKey: `http-${ws}`,
          stored: {
            credentials: { origin: API, auth: "bearer", secrets: { token: TOKEN } },
            expiresAt: null,
          },
        });
        await linkLogin(tx, ws, connection[ws] ?? "", loginId);
      });
    }
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("lands its records in wh.custom_daily and reads them back as custom metrics", async () => {
    const outcome = await syncConnection(deps, {
      workspaceId: A,
      connectionId: connection[A] ?? "",
      mode: "incremental",
    });
    expect(outcome).toMatchObject({ streams: [{ stream: "table_daily", status: "ok" }] });

    const landed = await conn.tenant.withWorkspace(A, (tx) => tx.select().from(customDaily));
    // 30 days, two campaigns, two metrics.
    expect(landed).toHaveLength(30 * 2 * 2);
    expect(new Set(landed.map((r) => r.metric))).toEqual(new Set(["spend", "calls"]));
    expect(landed.find((r) => r.metric === "spend" && r.dimsKey.includes("Print"))).toMatchObject({
      label: "Spend",
      value: "0.2",
      dimensions: { Campaign: "Print Insert" },
      sourceTz: "America/Denver",
    });

    const result = await conn.tenant.withWorkspace(A, (tx) =>
      queryMetrics(tx, {
        brandId: brand[A] ?? "",
        from: "2026-12-01",
        to: "2026-12-07",
        granularity: "total",
        metrics: ["custom.spend", "custom.calls"],
      }),
    );
    // 7 days of 10.1 + 0.2 and 2 + 1, exactly.
    expect(result.rows[0]?.values).toEqual({ "custom.spend": "72.1", "custom.calls": "21" });
  });

  it("keeps another workspace's rows and reads apart", async () => {
    await syncConnection(deps, {
      workspaceId: A,
      connectionId: connection[A] ?? "",
      mode: "incremental",
    });
    // B never synced: it sees none of A's rows, and A's brand reads nothing from B.
    const fromB = await conn.tenant.withWorkspace(B, (tx) => tx.select().from(customDaily));
    expect(fromB).toEqual([]);
    await expect(
      conn.tenant.withWorkspace(B, (tx) =>
        queryMetrics(tx, {
          brandId: brand[A] ?? "",
          from: "2026-12-01",
          to: "2026-12-07",
          granularity: "total",
          metrics: ["custom.spend"],
        }),
      ),
    ).rejects.toThrow(QueryError);
  });
});
