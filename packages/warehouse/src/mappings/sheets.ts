// Google Sheets into wh (ADR 0015): each mapped number column of a row is one wh.custom_daily
// row, under the metric key its header makes. A blank cell is no row: no data, not zero.
import { createHash } from "node:crypto";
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

/** The longest metric key after `custom.`, in characters, and the longest label kept. */
export const CUSTOM_METRIC_MAX = 64;
const LABEL_MAX = 200;
// A long key keeps this many characters, then `_` and a hash of the whole key, so two long
// headers that start alike stay two metrics.
const KEPT = CUSTOM_METRIC_MAX - 9;

const hash8 = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 8);

/**
 * The metric a column's header makes: lowercased, each run of characters that aren't letters,
 * marks or digits one `_`, trimmed. "Spend ($)" is `spend`, "Offline leads" is `offline_leads`.
 * A styled capital (ℝ, 𝐒) reads as its plain letter. Past 64 characters it's cut, with a hash of
 * the whole key so it stays its own. Empty when the header has no letters or digits. The query
 * API's pattern for `custom.` keys (packages/core) accepts every key this makes.
 */
export function customMetricSlug(header: string): string {
  const slug = header
    .toLowerCase()
    .replace(/[\p{Lu}\p{Lt}]/gu, (c) => c.normalize("NFKC").toLowerCase())
    .replace(/[^\p{Ll}\p{Lo}\p{Lm}\p{M}\p{N}]+/gu, "_")
    .replace(/^[_\p{M}]+|_+$/gu, "");
  const chars = Array.from(slug);
  if (chars.length <= CUSTOM_METRIC_MAX) return slug;
  return `${chars.slice(0, KEPT).join("").replace(/_+$/, "")}_${hash8(slug)}`;
}

/**
 * Each number column's metric, in the sheet's order. A column whose header makes no key, or the
 * key of a column before it, gets its own: the key (or `column`) and a hash of its header. Two
 * columns are never added up as one, and no column is left out.
 */
export function customMetricKeys(headers: readonly string[]): Map<string, string> {
  const keys = new Map<string, string>();
  const taken = new Set<string>();
  for (const header of headers) {
    let key = customMetricSlug(header);
    if (key === "" || taken.has(key)) {
      const base = Array.from(key === "" ? "column" : key)
        .slice(0, KEPT)
        .join("")
        .replace(/_+$/, "");
      key = `${base}_${hash8(header)}`;
    }
    taken.add(key);
    keys.set(header, key);
  }
  return keys;
}

export const sheetsTableDaily = defineWhMapping({
  provider: "sheets",
  stream: "table_daily",
  table: customDaily,
  payload: tableDaily,
  map: (row, ctx) => {
    const keys = customMetricKeys(Object.keys(row.measures));
    return Object.entries(row.measures).flatMap(([header, value]) =>
      value === null
        ? []
        : [
            {
              workspaceId: ctx.workspaceId,
              connectionId: ctx.connectionId,
              date: row.date,
              dimsKey: row.key,
              metric: keys.get(header) ?? customMetricSlug(header),
              label: Array.from(header).slice(0, LABEL_MAX).join(""),
              dimensions: row.dimensions,
              sourceTz: ctx.sourceTz,
              value,
              runId: ctx.runId,
            },
          ],
    );
  },
});
