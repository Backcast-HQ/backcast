// The picked metrics a brand's pickers, targets and MCP offer (ADR 0044): each once, with its one
// source, its platform's label, a unit from its type and how it adds up. Only connections in
// reports count, only with the flag on, and one workspace never sees another's.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connectionFieldPicks,
  connections,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { brandPickedMetrics, pickedMetricUnit } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const otherBrand = randomUUID();
const site = randomUUID();
const blog = randomUUID();
const hidden = randomUUID();
const otherSite = randomUUID();

const metric = (id: string, key: string, label: string, type: string, aggregation: string) => ({
  id,
  kind: "metric",
  family: "event",
  label,
  type,
  aggregation,
  key,
});
const QUOTE = metric(
  "customEvent:quote_value",
  "field.custom_event.quote_value@ga4",
  "Quote value",
  "amount",
  "sum",
);
const SCROLLERS = metric(
  "scrolledUsers",
  "field.scrolled_users@ga4",
  "Scrolled users",
  "count",
  "distinct",
);
const HIDDEN = metric(
  "customEvent:hidden",
  "field.custom_event.hidden@ga4",
  "Hidden",
  "count",
  "sum",
);
const THEIRS = metric(
  "customEvent:theirs",
  "field.custom_event.theirs@ga4",
  "Theirs",
  "count",
  "sum",
);

describe.runIf(adminUrl)("a brand's picked metrics", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;

  beforeEach(() => {
    vi.stubEnv("BACKCAST_SOURCE_FIELDS", "on");
  });

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_picked_options");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, b, conns] of [
      [
        A,
        brand,
        [
          [site, true],
          [blog, true],
          [hidden, false],
        ],
      ],
      [B, otherBrand, [[otherSite, true]]],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx
          .insert(workspaces)
          .values({ id: ws, name: ws.slice(0, 8), slug: `w${ws.slice(0, 8)}` });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: b,
          name: "brand",
          reportingTimeZone: "America/New_York",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values(
          conns.map(([id, inReports]) => ({
            workspaceId: ws,
            id,
            brandId: b,
            provider: "ga4",
            externalAccountId: id,
            name: id.slice(0, 8),
            inReports,
            accountTimeZone: "America/New_York",
            accountCurrency: "USD",
          })),
        );
      });
    }
    const pick = (ws: string, connectionId: string, field: { id: string; key: string }) => ({
      workspaceId: ws,
      connectionId,
      pickKey: field.id,
      fields: [field] as never,
      key: field.key,
      familyMetrics: {},
      status: "live" as const,
    });
    await c.tenant.withWorkspace(A, (tx) =>
      tx.insert(connectionFieldPicks).values([
        pick(A, site, QUOTE),
        // Picked on both accounts: offered once.
        pick(A, blog, QUOTE),
        pick(A, blog, SCROLLERS),
        // Out of reports: not offered.
        pick(A, hidden, HIDDEN),
      ]),
    );
    await c.tenant.withWorkspace(B, (tx) =>
      tx.insert(connectionFieldPicks).values([pick(B, otherSite, THEIRS)]),
    );
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("lists each once, by source and label, with its unit and how it adds up", async () => {
    const listed = await c.tenant.withWorkspace(A, (tx) => brandPickedMetrics(tx, brand));
    expect(listed).toEqual([
      {
        key: QUOTE.key,
        source: "ga4",
        label: "Quote value",
        field: QUOTE.id,
        unit: "currency",
        aggregation: "sum",
      },
      {
        key: SCROLLERS.key,
        source: "ga4",
        label: "Scrolled users",
        field: SCROLLERS.id,
        unit: "count",
        aggregation: "distinct",
      },
    ]);
  });

  it("lists none with the flag off", async () => {
    vi.stubEnv("BACKCAST_SOURCE_FIELDS", "off");
    expect(await c.tenant.withWorkspace(A, (tx) => brandPickedMetrics(tx, brand))).toEqual([]);
  });

  it("never lists another workspace's picks", async () => {
    expect(await c.tenant.withWorkspace(A, (tx) => brandPickedMetrics(tx, otherBrand))).toEqual([]);
    const theirs = await c.tenant.withWorkspace(B, (tx) => brandPickedMetrics(tx, otherBrand));
    expect(theirs.map((m) => m.key)).toEqual([THEIRS.key]);
  });

  it("formats an amount as currency and a duration in seconds", () => {
    expect(pickedMetricUnit("amount")).toBe("currency");
    expect(pickedMetricUnit("duration")).toBe("seconds");
    expect(pickedMetricUnit("percent")).toBe("percent");
    expect(pickedMetricUnit("number")).toBe("count");
    expect(pickedMetricUnit(null)).toBe("count");
  });
});
