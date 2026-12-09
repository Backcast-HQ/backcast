// Search Console streams into wh (ADR 0002). Search Console's days are always Pacific, whatever
// the property or the connection, so the mapping sets that zone itself. Search Console reports average position; wh stores position times
// impressions, multiplied exactly, so average position over any range is a ratio of sums.
import { decimalString } from "@backcast/connectors-sdk";
import { searchDeviceDaily, searchQueryDaily } from "@backcast/db";
import { z } from "zod";
import { multiplyDecimal } from "../decimal.ts";
import { defineWhMapping } from "../wh.ts";

const count = z.int().nonnegative();

/** The zone every Search Console day is in. */
export const GSC_TZ = "America/Los_Angeles";

/** Search Console never reports a position above the first result: it is 1 or more. */
const atLeastOne = (row: { impressions: number; position: string }) =>
  row.impressions === 0 || /^0*[1-9]/.test(row.position);
const positionRule = {
  message: "position is at least 1 where there are impressions",
  path: ["position"],
};

/** search_by_device_daily: web search per day and device, keyed [device]. The totals. */
export const searchByDeviceDaily = z
  .object({
    date: z.iso.date(),
    device: z.enum(["DESKTOP", "MOBILE", "TABLET"]),
    clicks: count,
    impressions: count,
    /** Average position, as Search Console reports it. */
    position: decimalString,
  })
  .refine(atLeastOne, positionRule);

/**
 * search_by_query_daily: web search per day and query, keyed [kind, query]. Capped: the tail past
 * the per-day cap is one row of kind "other" with query "(other)", never used for totals.
 */
export const searchByQueryDaily = z
  .object({
    date: z.iso.date(),
    kind: z.enum(["query", "other"]),
    query: z.string().min(1).max(1000),
    clicks: count,
    impressions: count,
    position: decimalString,
  })
  .refine((row) => row.kind === "query" || row.query === "(other)", {
    message: 'the folded tail has query "(other)"',
    path: ["query"],
  })
  .refine(atLeastOne, positionRule);

export const gscDevices = defineWhMapping({
  provider: "gsc",
  stream: "search_by_device_daily",
  table: searchDeviceDaily,
  payload: searchByDeviceDaily,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      device: row.device,
      sourceTz: GSC_TZ,
      clicks: row.clicks,
      impressions: row.impressions,
      positionImpressions: multiplyDecimal(row.position, row.impressions),
      runId: ctx.runId,
    },
  ],
});

export const gscQueries = defineWhMapping({
  provider: "gsc",
  stream: "search_by_query_daily",
  table: searchQueryDaily,
  payload: searchByQueryDaily,
  map: (row, ctx) => [
    {
      workspaceId: ctx.workspaceId,
      connectionId: ctx.connectionId,
      date: row.date,
      query: row.query,
      folded: row.kind === "other",
      sourceTz: GSC_TZ,
      clicks: row.clicks,
      impressions: row.impressions,
      positionImpressions: multiplyDecimal(row.position, row.impressions),
      runId: ctx.runId,
    },
  ],
});
