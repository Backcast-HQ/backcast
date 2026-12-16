// The daily catalog read's judgement of a connection's picks (ADR 0044, Decision 10).
import type { FieldEntry, FieldFamily } from "@backcast/connectors-sdk";
import { describe, expect, it } from "vitest";
import { CATALOG_EVERY_MS, catalogDue, judgePicks } from "../src/pick-catalog.ts";

const family: FieldFamily = {
  id: "event",
  label: "Events",
  cutOf: "events_daily",
  baseDimensions: ["eventName"],
  standardMetrics: [
    { id: "eventCount", type: "count", aggregation: "sum", key: "event_count" },
    { id: "eventValue", type: "amount", aggregation: "sum" },
  ],
  rankBy: "eventCount",
};
const connector = { fields: { families: [family] } } as never;
const entry = (id: string, extra: Partial<FieldEntry> = {}): FieldEntry => ({
  id,
  kind: "dimension",
  label: id,
  family: "event",
  origin: "metadata",
  ...extra,
});
const dim = (id: string) => ({ id, kind: "dimension", family: "event" });

describe("the picks' catalog read", () => {
  it("is due for a pick never seen or not seen in a day", () => {
    const now = new Date("2026-12-02T00:00:00Z");
    const seen = (ms: number) => [
      { pickKey: "a", fields: [], lastSeenAt: new Date(now.getTime() - ms) },
    ];
    expect(catalogDue([{ pickKey: "a", fields: [], lastSeenAt: null }], now)).toBe(true);
    expect(catalogDue(seen(CATALOG_EVERY_MS - 1000), now)).toBe(false);
    expect(catalogDue(seen(CATALOG_EVERY_MS), now)).toBe(true);
  });

  it("sees a pick whose every field is offered, renamed ones included, and writes family metrics", () => {
    const read = judgePicks(
      connector,
      [
        { pickKey: "form", fields: [dim("form")], lastSeenAt: null },
        { pickKey: "form|page", fields: [dim("form"), dim("page")], lastSeenAt: null },
        { pickKey: "old", fields: [dim("old")], lastSeenAt: null },
        {
          pickKey: "quote",
          fields: [{ id: "quote", kind: "metric", family: "event" }],
          lastSeenAt: null,
        },
      ],
      [entry("form"), entry("new", { replaces: ["old"] }), entry("quote", { kind: "metric" })],
    );
    expect(read.seen).toEqual(["form", "old", "quote"]);
    expect(read.missing).toEqual(["form|page"]);
    // Dimension picks only; a metric's rows are its own.
    expect(Object.fromEntries(read.familyMetrics)).toEqual({
      form: { event_count: "eventCount" },
      "form|page": { event_count: "eventCount" },
      old: { event_count: "eventCount" },
    });
  });
});
