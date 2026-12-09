// Google Sheets into wh (ADR 0015): each mapped number column of a row is one wh.custom_daily
// row, under the metric key its header makes. A blank cell is no row: no data, not zero.
import { decimalString } from "@backcast/connectors-sdk";
import { customDaily } from "@backcast/db";
import { z } from "zod";
import { defineWhMapping } from "../wh.ts";

/** table_daily: one row per day and set of text values, as the connector reads a kept table. */
export const tableDaily = z.object({
  date: z.iso.date(),
  /** The row's text values joined: the stream's key. */
  key: z.string(),
  dimensions: z.record(z.string(), z.string().nullable()),
  measures: z.record(z.string(), decimalString.nullable()),
});

/** The longest metric key after `custom.`, and the longest label kept. */
export const CUSTOM_METRIC_MAX = 64;
const LABEL_MAX = 200;

/**
 * The metric a column's header makes: lowercased, each run of characters that aren't letters or
 * digits one `_`, trimmed. "Spend ($)" is `spend`, "Offline leads" is `offline_leads`. Empty when
 * the header has no letters or digits, and such a column loads nothing.
 */
export function customMetricSlug(header: string): string {
  return header
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, CUSTOM_METRIC_MAX)
    .replace(/_+$/, "");
}

export const sheetsTableDaily = defineWhMapping({
  provider: "sheets",
  stream: "table_daily",
  table: customDaily,
  payload: tableDaily,
  map: (row, ctx) => {
    // Two headers that make the same key in one sheet add up, as their columns would.
    const byMetric = new Map<string, { label: string; values: string[] }>();
    for (const [header, value] of Object.entries(row.measures)) {
      const metric = customMetricSlug(header);
      if (value === null || metric === "") continue;
      const entry = byMetric.get(metric) ?? { label: header.slice(0, LABEL_MAX), values: [] };
      entry.values.push(value);
      byMetric.set(metric, entry);
    }
    return [...byMetric].map(([metric, { label, values }]) => ({
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      dimsKey: row.key,
      metric,
      label,
      dimensions: row.dimensions,
      sourceTz: ctx.sourceTz,
      value: values.length === 1 ? (values[0] as string) : sumDecimals(values),
      runId: ctx.runId,
    }));
  },
});

/** Exact sum of decimal strings, without floats. */
function sumDecimals(values: readonly string[]): string {
  const parsed = values.map((v) => {
    const negative = v.startsWith("-");
    const [whole = "0", fraction = ""] = v.replace(/^[-+]/, "").split(".");
    return { negative, whole, fraction };
  });
  const scale = Math.max(...parsed.map((p) => p.fraction.length));
  let total = 0n;
  for (const p of parsed) {
    const n = BigInt(p.whole + p.fraction.padEnd(scale, "0"));
    total += p.negative ? -n : n;
  }
  const negative = total < 0n;
  const digits = (negative ? -total : total).toString().padStart(scale + 1, "0");
  const whole = digits.slice(0, digits.length - scale);
  const fraction = scale > 0 ? `.${digits.slice(digits.length - scale)}` : "";
  return `${negative ? "-" : ""}${whole}${fraction}`;
}
