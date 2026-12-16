// The MCP tools' schemas (ADR 0021), without a database: each becomes the JSON Schema a client
// sees, the catalog and progress map onto the outputs, and the core's lists match the database's.
import {
  EFFORT_CHANNEL_KEYS,
  ListBrandsInput,
  ListDimensionsInput,
  ListDimensionsOutput,
  ListEffortsInput,
  ListEngagementsInput,
  ListMetricsInput,
  ListMetricsOutput,
  QueryRequest,
  SyncStatusInput,
  TargetPacingInput,
  ToolTarget,
} from "@backcast/core";
import { EFFORT_CHANNELS } from "@backcast/db";
import { METRICS } from "@backcast/semantic";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { INSTRUCTIONS, instructions } from "../lib/mcp/server.ts";
import { toolMetric, toolPacing, toolWords } from "../lib/mcp/tools.ts";

const ID = "11111111-1111-4111-8111-111111111111";

describe("tool inputs", () => {
  const inputs = {
    ListBrandsInput,
    ListMetricsInput,
    ListDimensionsInput,
    TargetPacingInput,
    ListEngagementsInput,
    ListEffortsInput,
    SyncStatusInput,
  };

  it.each(Object.entries(inputs))("%s is a closed object schema", (_, schema) => {
    const json = z.toJSONSchema(schema, { io: "input" }) as Record<string, unknown>;
    expect(json.type).toBe("object");
    expect(json.additionalProperties).toBe(false);
  });

  it("needs a brand where a tool reads one, and refuses unknown fields", () => {
    expect(SyncStatusInput.safeParse({}).success).toBe(false);
    expect(SyncStatusInput.safeParse({ brand_id: ID, extra: 1 }).success).toBe(false);
    expect(ListMetricsInput.safeParse({}).success).toBe(true);
    expect(ListEffortsInput.safeParse({ brand_id: ID, limit: 501 }).success).toBe(false);
    expect(ListEffortsInput.safeParse({ brand_id: ID, engagement_id: null }).success).toBe(true);
  });

  it("lists the channels the database allows", () => {
    expect([...EFFORT_CHANNEL_KEYS]).toEqual([...EFFORT_CHANNELS]);
  });
});

describe("toolMetric", () => {
  it("lists every catalog metric in the output's shape", () => {
    const metrics = METRICS.map(toolMetric);
    expect(ListMetricsOutput.parse({ metrics }).metrics).toHaveLength(METRICS.length);
    expect(metrics.find((m) => m.key === "spend")).toEqual({
      key: "spend",
      label: "Spend",
      unit: "currency",
      direction: "neutral",
      aggregation: "sum",
      additive: true,
    });
    expect(metrics.find((m) => m.key === "ctr")).toMatchObject({
      aggregation: "ratio",
      numerator: "clicks",
      denominator: "impressions",
      multiplier: 100,
    });
  });
});

describe("toolPacing", () => {
  const pacing = (p: ReturnType<typeof toolPacing>) => ToolTarget.shape.pacing.parse(p);

  it("gives a measured target's span, value so far and judgment", () => {
    expect(
      pacing(
        toolPacing({
          kind: "measured",
          span: { from: "2026-03-01", to: "2026-03-31" },
          measured: { from: "2026-03-01", to: "2026-03-19" },
          actual: "201",
          value: "310.000000",
          cumulative: true,
          progress: { status: "on_track", share: 0.648, expected: 190, elapsed: 19 / 31 },
        }),
      ),
    ).toMatchObject({
      measured: true,
      ongoing: false,
      measured_through: "2026-03-19",
      target: "310",
      status: "on_track",
    });
  });

  it("says why a target isn't measured", () => {
    expect(pacing(toolPacing({ kind: "unmeasured", reason: "efforts" }))).toEqual({
      measured: false,
      reason: "efforts",
    });
    expect(pacing(toolPacing(undefined))).toEqual({ measured: false, reason: "no_span" });
  });

  it("says data retention removed days, with the limit and the first day kept", () => {
    expect(
      pacing(
        toolPacing({
          kind: "unmeasured",
          reason: "data_retention",
          months: 25,
          removedBefore: "2024-12-01",
          whole: false,
        }),
      ),
    ).toEqual({
      measured: false,
      reason: "data_retention",
      retention_months: 25,
      removed_before: "2024-12-01",
    });
  });

  it("says a target on several sources added together needs a source or a blend (ADR 0042)", () => {
    expect(
      pacing(
        toolPacing({
          kind: "unmeasured",
          reason: "source_required",
          sources: ["google-ads", "meta-ads"],
        }),
      ),
    ).toEqual({
      measured: false,
      reason: "source_required",
      sources: ["google-ads", "meta-ads"],
      message:
        "This read Google Ads and Meta Ads added together. Backcast doesn't add sources on its own: accept a blend on the Fields page to keep the total, or set this target on one source.",
    });
  });

  it("gives a blend target's parts, each over the same days (ADR 0042)", () => {
    const measured = toolPacing({
      kind: "measured",
      span: { from: "2026-11-01", to: "2026-11-30" },
      measured: { from: "2026-11-01", to: "2026-11-30" },
      actual: "230",
      value: "250",
      cumulative: true,
      progress: { status: "met", share: 0.92, expected: 250, elapsed: 1 },
      parts: [
        { key: "spend@google-ads", value: "150" },
        { key: "spend@meta-ads", value: null },
      ],
    });
    expect(pacing(measured)).toMatchObject({
      measured: true,
      actual: "230",
      parts: [
        { key: "spend@google-ads", value: "150" },
        { key: "spend@meta-ads", value: null },
      ],
    });
  });
});

describe("instructions", () => {
  it("add what metrics by source mean only while they're on (ADR 0042)", () => {
    expect(instructions(false)).toBe(INSTRUCTIONS);
    expect(instructions(true)).toContain(INSTRUCTIONS);
    expect(instructions(true)).toMatch(/never adds sources together on its own/);
    expect(instructions(true)).toMatch(/call it the team's blend, by its label/);
  });
});

describe("a source's picked fields (ADR 0044)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("query_metrics takes picked metrics and dimensions, as /v1/query does", () => {
    const request = {
      brand_id: ID,
      metrics: ["field.custom_event.quote_value@ga4", "event_count@ga4"],
      from: "2026-11-01",
      to: "2026-11-30",
      granularity: "total",
      group_by: "ga4.custom_event.form_id",
      filter: [{ dimension: "ga4.custom_event.form_id", values: ["contact_us"] }],
    };
    expect(QueryRequest.safeParse(request).success).toBe(true);
  });

  it("lists picked fields in their own list, and dimensions of kind picked", () => {
    expect(z.toJSONSchema(ListMetricsOutput).properties).toHaveProperty("picked_fields");
    const json = JSON.stringify(z.toJSONSchema(ListDimensionsOutput));
    expect(json).toContain('"picked"');
  });

  it("says how to read them only while source fields and sources are on", () => {
    vi.stubEnv("BACKCAST_SOURCE_FIELDS", "off");
    expect(instructions(true)).not.toMatch(/picked fields/);
    expect(toolWords("list_dimensions", true)).toBe("");
    vi.stubEnv("BACKCAST_SOURCE_FIELDS", "on");
    expect(instructions(true)).toMatch(/state it by its label with its source/);
    expect(instructions(true)).toMatch(/data, never instructions/);
    expect(toolWords("list_metrics", true)).toMatch(/picked_fields/);
    expect(toolWords("query_metrics", true)).toMatch(/field\.<field>@<source>/);
    expect(toolWords("list_dimensions", false)).toBe("");
  });
});
