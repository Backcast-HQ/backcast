// The Sheets mapping into wh.custom_daily (ADR 0015): metric keys from headers, blanks as no row,
// exact values, and a load of real rows kept to its workspace.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  customDaily,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { asc } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkWhMappings, mappings, rawDestination } from "../src/index.ts";

const ctx = { workspaceId: "ws", connectionId: "conn", runId: "run", sourceTz: "Europe/Berlin" };

const row = (measures: Record<string, string | null>, date = "2026-03-01") =>
  mappings.tableDaily.parse({
    date,
    key: "Radio\u0000North",
    dimensions: { Channel: "Radio", Region: "North" },
    measures,
  });

describe("customMetricSlug", () => {
  it("makes a key from a header", () => {
    expect(mappings.customMetricSlug("Spend ($)")).toBe("spend");
    expect(mappings.customMetricSlug("Offline leads")).toBe("offline_leads");
    expect(mappings.customMetricSlug("  Calls -- answered ")).toBe("calls_answered");
    expect(mappings.customMetricSlug("Umsätze")).toBe("umsätze");
    expect(mappings.customMetricSlug("$$$")).toBe("");
    // Marks are part of a word, not a separator.
    expect(mappings.customMetricSlug("बिक्री")).toBe("बिक्री");
    expect(mappings.customMetricSlug("ﬁles")).not.toBe(mappings.customMetricSlug("files"));
  });

  it("cuts a long header to 64 characters, keeping two that start alike apart", () => {
    const north = mappings.customMetricSlug(`${"a".repeat(70)} north`);
    const south = mappings.customMetricSlug(`${"a".repeat(70)} south`);
    expect(north).not.toBe(south);
    expect(north).toMatch(/^a{55}_[0-9a-f]{8}$/);
    expect(mappings.customMetricSlug("a".repeat(64))).toBe("a".repeat(64));
    // Cut by characters, never inside one.
    const astral = mappings.customMetricSlug("𠀀".repeat(70));
    expect(Array.from(astral)).toHaveLength(64);
    expect(astral).not.toMatch(/[\uD800-\uDFFF]/u);
  });

  it("makes keys the query API accepts", () => {
    const key =
      /^custom\.[\p{Ll}\p{Lo}\p{Lm}\p{N}](?:[\p{Ll}\p{Lo}\p{Lm}\p{M}\p{N}_]{0,62}[\p{Ll}\p{Lo}\p{Lm}\p{M}\p{N}])?$/u;
    for (const header of [
      "Spend",
      "İletişim",
      "बिक्री",
      "ǅemal",
      "_x_",
      "Ⅻ sales",
      "𠀀".repeat(70),
      `${"é".repeat(80)}`,
    ]) {
      const slug = mappings.customMetricSlug(header);
      if (slug !== "") expect(`custom.${slug}`, header).toMatch(key);
    }
  });
});

describe("sheets mapping", () => {
  it("is still one stream per provider and table", () => {
    expect(() => checkWhMappings(mappings.allMappings)).not.toThrow();
  });

  it("makes a row per filled number column, and none for a blank", () => {
    const out = mappings.sheetsTableDaily.map(row({ "Spend ($)": "12.50", Leads: null }), ctx);
    expect(out).toEqual([
      {
        workspaceId: "ws",
        connectionId: "conn",
        date: "2026-03-01",
        dimsKey: "Radio\u0000North",
        metric: "spend",
        label: "Spend ($)",
        dimensions: { Channel: "Radio", Region: "North" },
        sourceTz: "Europe/Berlin",
        value: "12.50",
        runId: "run",
      },
    ]);
  });

  it("loads a CSV file's table the same way, as the csv provider's stream", () => {
    const r = row({ "Spend ($)": "12.50", Leads: "3" });
    expect(mappings.csvTableDaily).toMatchObject({
      provider: "csv",
      stream: "table_daily",
      table: mappings.sheetsTableDaily.table,
    });
    expect(mappings.csvTableDaily.map(r, ctx)).toEqual(mappings.sheetsTableDaily.map(r, ctx));
    expect(mappings.windowLoaderFor("csv", "table_daily")).toBeDefined();
  });

  it("loads an HTTP request's records the same way, as the http provider's stream", () => {
    const r = row({ Spend: "12.50", Clicks: "3" });
    expect(mappings.httpTableDaily).toMatchObject({
      provider: "http",
      stream: "table_daily",
      table: mappings.sheetsTableDaily.table,
    });
    expect(mappings.httpTableDaily.map(r, ctx)).toEqual(mappings.sheetsTableDaily.map(r, ctx));
    expect(mappings.windowLoaderFor("http", "table_daily")).toBeDefined();
  });

  it("gives every column of a clash, and a header that makes no key, a key of its own", () => {
    const out = mappings.sheetsTableDaily.map(
      row({ Spend: "0.1", "spend!": "2", ℝevenue: "3", Revenue: "4", $$: "5", Leads: "6" }),
      ctx,
    );
    const key = (label: string) => out.find((r) => r.label === label)?.metric;
    expect(key("Leads")).toBe("leads");
    for (const [label, base] of [
      ["Spend", "spend"],
      ["spend!", "spend"],
      ["ℝevenue", "revenue"],
      ["Revenue", "revenue"],
      ["$$", "column"],
    ]) {
      expect(key(label as string)).toMatch(new RegExp(`^${base}_[0-9a-f]{8}$`));
    }
    expect(new Set(out.map((r) => r.metric)).size).toBe(6);
  });

  it("makes the same keys whatever order the headers come in", () => {
    const headers = ["Revenue", "ℝevenue", "Spend", "2024", "$$"];
    const forward = mappings.customMetricKeys(headers);
    const backward = mappings.customMetricKeys([...headers].reverse());
    expect(Object.fromEntries(backward)).toEqual(Object.fromEntries(forward));
  });

  it("never gives a hashed key to two columns", () => {
    const first = mappings.customMetricKeys(["Revenue", "Revenue!"]).get("Revenue") ?? "";
    // A header spelled like that hashed key, beside the two that clash.
    const keys = mappings.customMetricKeys(["Revenue", "Revenue!", first]);
    expect(new Set(keys.values()).size).toBe(3);
    expect(mappings.customMetricSlug("𝐒𝐀𝐋𝐄𝐒")).toBe("sales");
  });

  it("refuses a row that isn't a kept table's", () => {
    expect(
      mappings.tableDaily.safeParse({ date: "2026-03-01", key: "", dimensions: {} }).success,
    ).toBe(false);
    expect(
      mappings.tableDaily.safeParse({
        date: "2026-03-01",
        key: "",
        dimensions: {},
        measures: { Spend: "1e3" },
      }).success,
    ).toBe(false);
  });
});

describe.runIf(adminUrl)("sheets mapping, loaded", () => {
  const A = randomUUID();
  const B = randomUUID();
  const connA = randomUUID();
  const connB = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const window = { from: "2026-03-01", to: "2026-03-02" };
  const land = async (ws: string, conn: string, rows: object[]) => {
    await rawDestination({
      db: c,
      workspaceId: ws,
      runId: randomUUID(),
      streams: [{ name: "table_daily", key: ["key"] }],
    }).replaceWindow(conn, "table_daily", window, rows as never);
    const load = mappings.windowLoaderFor("sheets", "table_daily");
    if (!load) throw new Error("no sheets loader");
    return load({
      db: c,
      workspaceId: ws,
      connectionId: conn,
      stream: "table_daily",
      window,
      runId: randomUUID(),
      sourceTz: "Europe/Berlin",
    });
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_sheets_mapping");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, conn] of [
      [A, "alpha", connA],
      [B, "bravo", connB],
    ] as const) {
      const brand = randomUUID();
      await c.tenant.withWorkspace(ws, async (tx) => {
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
          id: conn,
          brandId: brand,
          provider: "sheets",
          externalAccountId: `${slug}-sheet!Spend`,
          name: slug,
        });
      });
    }
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("loads each number column as its own metric, and keeps each workspace to its own", async () => {
    const day = (date: string, channel: string, spend: string | null, leads: string | null) => ({
      date,
      key: channel,
      dimensions: { Channel: channel },
      measures: { "Spend (€)": spend, Leads: leads },
    });
    expect(
      await land(A, connA, [
        day("2026-03-01", "Radio", "100.25", "3"),
        day("2026-03-01", "Print", "40", null),
        day("2026-03-02", "Radio", null, "0"),
      ]),
    ).toBe(4);
    expect(await land(B, connB, [day("2026-03-01", "Radio", "7", "7")])).toBe(2);

    const read = (ws: string) =>
      c.tenant.withWorkspace(ws, (tx) =>
        tx
          .select({
            date: customDaily.date,
            dims: customDaily.dimsKey,
            metric: customDaily.metric,
            value: customDaily.value,
          })
          .from(customDaily)
          .orderBy(asc(customDaily.date), asc(customDaily.dimsKey), asc(customDaily.metric)),
      );
    expect(await read(A)).toEqual([
      { date: "2026-03-01", dims: "Print", metric: "spend", value: "40" },
      { date: "2026-03-01", dims: "Radio", metric: "leads", value: "3" },
      { date: "2026-03-01", dims: "Radio", metric: "spend", value: "100.25" },
      { date: "2026-03-02", dims: "Radio", metric: "leads", value: "0" },
    ]);
    expect(await read(B)).toHaveLength(2);

    // Restated: a corrected sheet replaces the window, it doesn't add to it.
    expect(await land(A, connA, [day("2026-03-01", "Radio", "90", null)])).toBe(1);
    expect(await read(A)).toEqual([
      { date: "2026-03-01", dims: "Radio", metric: "spend", value: "90" },
    ]);
  });
});
