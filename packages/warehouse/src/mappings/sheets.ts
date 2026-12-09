// Google Sheets into wh (ADR 0015): each mapped number column of a row is one wh.custom_daily
// row, under the metric key its header makes. A blank cell is no row: no data, not zero.
import { createHash } from "node:crypto";
import { ContractViolationError, decimalString } from "@backcast/connectors-sdk";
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

/** The longest metric key after `custom.`, in characters, and the longest label kept. */
export const CUSTOM_METRIC_MAX = 64;
const LABEL_MAX = 200;
// A long header keeps this many characters, then `_` and a hash of the whole header, so two long
// headers that start alike stay two metrics.
const KEPT = CUSTOM_METRIC_MAX - 9;

/**
 * The metric a column's header makes: lowercased, each run of characters that aren't letters,
 * marks or digits one `_`, trimmed. "Spend ($)" is `spend`, "Offline leads" is `offline_leads`.
 * Past 64 characters it's cut, with a hash of the header so it stays its own. Empty when the
 * header has no letters or digits, and such a column loads nothing. The query API's pattern for
 * `custom.` keys (packages/core) accepts every key this makes.
 */
export function customMetricSlug(header: string): string {
  const slug = header
    .toLowerCase()
    .replace(/[^\p{Ll}\p{Lo}\p{Lm}\p{M}\p{N}]+/gu, "_")
    .replace(/^[_\p{M}]+|_+$/gu, "");
  const chars = Array.from(slug);
  if (chars.length <= CUSTOM_METRIC_MAX) return slug;
  const hash = createHash("sha256").update(slug).digest("hex").slice(0, 8);
  return `${chars.slice(0, KEPT).join("").replace(/_+$/, "")}_${hash}`;
}

export const sheetsTableDaily = defineWhMapping({
  provider: "sheets",
  stream: "table_daily",
  table: customDaily,
  payload: tableDaily,
  map: (row, ctx) => {
    const seen = new Map<string, string>();
    const out: (typeof customDaily.$inferInsert)[] = [];
    for (const [header, value] of Object.entries(row.measures)) {
      const metric = customMetricSlug(header);
      if (metric === "") continue;
      // The connector refuses columns whose headers read alike, so two never make one key; if
      // they did, adding them up would report two columns as one.
      const other = seen.get(metric);
      if (other !== undefined) {
        throw new ContractViolationError(
          `the sheet's columns ${JSON.stringify(other)} and ${JSON.stringify(header)} make the same metric`,
        );
      }
      seen.set(metric, header);
      if (value === null) continue;
      out.push({
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        date: row.date,
        dimsKey: row.key,
        metric,
        label: Array.from(header).slice(0, LABEL_MAX).join(""),
        dimensions: row.dimensions,
        sourceTz: ctx.sourceTz,
        value,
        runId: ctx.runId,
      });
    }
    return out;
  },
});
