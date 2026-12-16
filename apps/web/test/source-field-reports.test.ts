// A source's picked fields in reports and targets (ADR 0044, step 7): the builder lists picked
// metrics under their source and picked dimensions by their labels, a module's answer names a
// picked metric by its platform's label and type, a table by a dimension whose values overlap has
// no total row, and a target on a picked metric is paced only when it adds up over days. Under RLS,
// nothing of another workspace's is offered.
import { randomUUID } from "node:crypto";
import type { QueryResponse, QueryWarning } from "@backcast/core";
import {
  brands,
  connect,
  connectionFieldPicks,
  connections,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { checkDefinition, starterControls } from "@backcast/reporting";
import { formatValue } from "@backcast/ui";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { brandDimensionNames, pickerLookups, pickerPickedDimensions } from "../lib/lookups-data.ts";
import { reportMetricOptions } from "../lib/report-metrics.ts";
import { withoutOverlapTotals, type Answer } from "../lib/report-run.ts";
import { moduleCsv } from "../lib/report-csv.ts";
import {
  canShare,
  dimensionLabel,
  metricInfo,
  metricNames,
  tableLines,
} from "../lib/report-view.ts";
import { isCumulative, loadTargetNames } from "../lib/target-progress.ts";
import { describeTarget, targetKeyAllowed } from "../lib/targets.ts";

const QUOTE = "field.custom_event.quote_value@ga4";
const SCROLLERS = "field.scrolled_users@ga4";
const FORM = "ga4.custom_event.form_id";

const answer = (warnings: QueryWarning[]): Answer => ({
  ok: true,
  response: { rows: [], meta: { warnings } } as unknown as QueryResponse,
});
const overlap: QueryWarning = {
  code: "overlapping_values",
  metric: "web_users@ga4",
  input: "web_users",
  dimension: FORM,
};

describe("picked fields in a module's answers", () => {
  it("drops the totals and a pivot's column totals when the values overlap", () => {
    const totals = answer([]);
    expect(
      Object.keys(withoutOverlapTotals({ main: answer([overlap]), totals, column_totals: totals })),
    ).toEqual(["main"]);
    expect(Object.keys(withoutOverlapTotals({ cells: answer([overlap]), totals }))).toEqual([
      "cells",
    ]);
    // Values that add up keep their total row.
    expect(withoutOverlapTotals({ main: answer([]), totals }).totals).toBe(totals);
  });

  it("names a picked metric by its platform's label and type, under its source", () => {
    const names = metricNames([
      {
        rows: [],
        meta: {
          warnings: [],
          picked_fields: [
            {
              metric: QUOTE,
              field: "customEvent:quote_value",
              label: "Quote value",
              type: "amount",
              unit: null,
              aggregation: "sum",
              status: "live",
              cadence_hours: null,
              missing_since: null,
              connection: { id: randomUUID(), name: "Store site" },
            },
          ],
        },
      } as unknown as QueryResponse,
    ]);
    expect(metricInfo(QUOTE, undefined, names)).toMatchObject({
      label: "Quote value · Google Analytics 4",
      name: "Quote value",
      source: "Google Analytics 4",
      unit: "currency",
    });
    // Never drawn as shares: it may count people per period, or overlap across a dimension.
    expect(canShare(QUOTE)).toBe(false);
  });

  it("takes picked keys in a module: a picked metric, by a picked dimension, filtered by it", () => {
    const definition = {
      version: 1,
      controls: starterControls(),
      tabs: [
        {
          id: "t1",
          name: "Forms",
          modules: [
            {
              id: "m1",
              type: "table",
              rows: { breakdown: FORM },
              metrics: [QUOTE, "event_count@ga4"],
              filters: [{ dimension: FORM, values: ["contact_us"] }],
              totals: true,
            },
          ],
        },
      ],
    };
    const checked = checkDefinition(definition);
    expect(checked.ok ? [] : checked.problems).toEqual([]);
  });

  it("shows no value, never $0.00, for a group with no rows of a picked metric", () => {
    const meta = {
      currency: "USD",
      time_zone: "America/New_York",
      complete_through: "2026-11-30",
      warnings: [],
    };
    const at = (form: string | null, quote: string | null, events: string) => ({
      from: "2026-11-01",
      to: "2026-11-30",
      dimensions: { [FORM]: form },
      values: { [QUOTE]: quote, "event_count@ga4": events },
    });
    const main: QueryResponse = {
      rows: [at(null, null, "502393"), at("contact_us", "2480", "62")],
      meta,
    };
    const table = {
      id: "m1",
      type: "table" as const,
      rows: { breakdown: FORM },
      metrics: [QUOTE, "event_count@ga4"],
    };
    const { lines } = tableLines(table, main, (r) => r.from);
    expect(lines.find((l) => l.value === null)?.values[QUOTE]).toBeNull();
    // The table's cell has no text to show, and the file's is empty.
    expect(formatValue(null, { unit: "currency", currency: "USD", locale: "en-US" })).toBeNull();
    const csv = moduleCsv(table, main, {
      metricLabel: (k) => (k === QUOTE ? "Quote value" : "Events"),
      dimensionLabel: () => "Form ID",
    });
    expect(csv?.slice(1).split("\r\n").slice(0, 3)).toEqual([
      "Form ID,Quote value,Events",
      "contact_us,2480,62",
      "(not set),,502393",
    ]);
  });

  it("labels a picked dimension by the name its platform gave", () => {
    expect(dimensionLabel(FORM, new Map([[FORM, "Form ID"]]))).toBe("Form ID");
  });
});

describe("targets on picked metrics", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("may name one with source fields and sourced metrics on", () => {
    vi.stubEnv("BACKCAST_SOURCE_FIELDS", "on");
    expect(targetKeyAllowed(QUOTE, true)).toBe(true);
    expect(targetKeyAllowed(QUOTE, false)).toBe(false);
    vi.stubEnv("BACKCAST_SOURCE_FIELDS", "off");
    expect(targetKeyAllowed(QUOTE, true)).toBe(false);
  });

  it("paces a sum, never people counted per period", () => {
    const picked = new Map([
      [QUOTE, "sum"],
      [SCROLLERS, "distinct"],
    ] as const);
    expect(isCumulative(QUOTE, undefined, undefined, picked)).toBe(true);
    expect(isCumulative(SCROLLERS, undefined, undefined, picked)).toBe(false);
    // One the brand didn't pick isn't paced.
    expect(isCumulative(QUOTE)).toBe(false);
    // A custom metric reading it is paced by it.
    const custom = new Map([
      [
        "metric.quotes_doubled@ga4",
        {
          kind: "calculated",
          op: "multiply",
          left: { kind: "metric", key: QUOTE },
          right: { kind: "number", value: "2" },
        },
      ],
    ]) as never;
    expect(isCumulative("metric.quotes_doubled@ga4", undefined, custom, picked)).toBe(true);
  });
});

const A = randomUUID();
const B = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();
const siteA = randomUUID();
const siteB = randomUUID();

describe.runIf(adminUrl)("picked fields in the builder's pickers", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;

  beforeEach(() => {
    vi.stubEnv("BACKCAST_SOURCE_FIELDS", "on");
    vi.stubEnv("BACKCAST_SOURCED_METRICS", "on");
    vi.stubEnv("BACKCAST_LOOKUP_TABLES", "on");
  });
  afterEach(() => vi.unstubAllEnvs());

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_source_field_reports");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, brand, site, label] of [
      [A, brandA, siteA, "Quote value"],
      [B, brandB, siteB, "Their value"],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx
          .insert(workspaces)
          .values({ id: ws, name: ws.slice(0, 8), slug: `w${ws.slice(0, 8)}` });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: "brand",
          reportingTimeZone: "America/New_York",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: site,
          brandId: brand,
          provider: "ga4",
          externalAccountId: site,
          name: "Store site",
          accountTimeZone: "America/New_York",
          accountCurrency: "USD",
        });
        const field = (id: string, kind: string, key: string, name: string, extra = {}) => ({
          id,
          kind,
          family: "event",
          label: name,
          key,
          ...extra,
        });
        await tx.insert(connectionFieldPicks).values([
          {
            workspaceId: ws,
            connectionId: site,
            pickKey: "customEvent:quote_value",
            fields: [
              field("customEvent:quote_value", "metric", QUOTE, label, {
                type: "amount",
                aggregation: "sum",
              }),
            ] as never,
            key: QUOTE,
            familyMetrics: {},
            status: "live",
          },
          {
            workspaceId: ws,
            connectionId: site,
            pickKey: "customEvent:form_id",
            fields: [
              field("customEvent:form_id", "dimension", FORM, ws === A ? "Form ID" : "Their form"),
            ] as never,
            key: FORM,
            familyMetrics: { event_count: "eventCount" },
            status: "live",
          },
        ]);
      });
    }
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("lists a picked metric under its source, and a picked dimension by its label", async () => {
    const options = await c.tenant.withWorkspace(A, (tx) => reportMetricOptions(tx, brandA));
    expect(options.find((o) => o.key === QUOTE)).toEqual({
      key: QUOTE,
      label: "Quote value · Google Analytics 4",
      custom: false,
      unit: "currency",
      group: "Google Analytics 4",
    });
    const dims = await c.tenant.withWorkspace(A, (tx) => pickerPickedDimensions(tx, brandA));
    expect(dims).toEqual([{ key: FORM, label: "Form ID · Google Analytics 4" }]);
    const names = await c.tenant.withWorkspace(A, (tx) => brandDimensionNames(tx, brandA));
    expect(names.get(FORM)).toBe("Form ID");
    const targetNames = await c.tenant.withWorkspace(A, (tx) =>
      loadTargetNames(tx, brandA, [QUOTE]),
    );
    expect(
      describeTarget(
        { metricKey: QUOTE, rule: "reach", period: "month", value: "9000" },
        "USD",
        "en-US",
        targetNames,
      ),
    ).toBe("Reach $9,000 quote value from Google Analytics 4 each month");
    expect(targetNames.get(QUOTE)).toMatchObject({
      name: "Quote value",
      source: "Google Analytics 4",
    });
    // Lookups on a picked dimension say what they name by its label (none here yet).
    expect(await c.tenant.withWorkspace(A, (tx) => pickerLookups(tx, brandA))).toEqual([]);
  });

  it("offers none with source fields off", async () => {
    vi.stubEnv("BACKCAST_SOURCE_FIELDS", "off");
    const options = await c.tenant.withWorkspace(A, (tx) => reportMetricOptions(tx, brandA));
    expect(options.some((o) => o.key === QUOTE)).toBe(false);
    expect(await c.tenant.withWorkspace(A, (tx) => pickerPickedDimensions(tx, brandA))).toEqual([]);
  });

  it("offers nothing of another workspace's, even asked for its brand", async () => {
    const options = await c.tenant.withWorkspace(A, (tx) => reportMetricOptions(tx, brandB));
    expect(options.some((o) => o.key === QUOTE)).toBe(false);
    expect(await c.tenant.withWorkspace(A, (tx) => pickerPickedDimensions(tx, brandB))).toEqual([]);
    const theirs = await c.tenant.withWorkspace(B, (tx) => reportMetricOptions(tx, brandB));
    expect(theirs.find((o) => o.key === QUOTE)?.label).toBe("Their value · Google Analytics 4");
  });
});
