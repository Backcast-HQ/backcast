import { z } from "zod";
import { isDateString, isTimeZone } from "./dates.ts";
import { PICKED_STREAM, PICKS_CONFIG_KEY } from "./fields.ts";
import type { BaseRow, ConnectorDefinition, StreamDefinition } from "./types.ts";

export const STREAM_DEFAULTS = {
  restatementWindowDays: 60,
  reportingLagDays: 0,
  backfillDays: 365,
} as const;

/** The longest restatement window or backfill a stream may ask for: 20 years (7,305 days). */
export const MAX_WINDOW_DAYS = 7305;

type StreamInput<C, K, Row extends BaseRow> = Omit<
  StreamDefinition<C, K, Row>,
  keyof typeof STREAM_DEFAULTS | "key"
> &
  Partial<Pick<StreamDefinition<C, K, Row>, keyof typeof STREAM_DEFAULTS>> & {
    /** Columns that identify a row within one date (checked against the row type here). */
    key: readonly (keyof Row & string)[];
  };

/**
 * Fills in default windows and checks `key` against the row type. Returns the stream typed with
 * plain rows so it fits a connector's `streams` list; the harness validates rows at run time.
 */
export function defineStream<C, K, Row extends BaseRow>(
  stream: StreamInput<C, K, Row>,
): StreamDefinition<C, K> {
  return { ...STREAM_DEFAULTS, ...stream } as StreamDefinition<
    C,
    K,
    Row
  > as unknown as StreamDefinition<C, K>;
}

const metadata = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{1,40}$/),
  name: z.string().min(1),
  sdkVersion: z.literal(1),
  api: z.object({
    version: z.string().min(1),
    sunsetsOn: z.string().refine(isDateString, "YYYY-MM-DD").nullable(),
    docsUrl: z.url(),
    alsoSupported: z
      .array(
        z.object({
          version: z.string().min(1),
          sunsetsOn: z.string().refine(isDateString, "YYYY-MM-DD").nullable(),
        }),
      )
      .optional(),
  }),
  refreshMarginSeconds: z.int().min(30).max(86_400).optional(),
  rateLimit: z.object({
    concurrency: z.int().min(1).max(50),
    requestsPerMinute: z.int().positive().optional(),
    sharedBy: z.enum(["connection", "account", "app"]).optional(),
  }),
  streams: z
    .array(
      z
        .object({
          name: z.string().regex(/^[a-z][a-z0-9_]{1,60}$/),
          grain: z.enum(["day", "week", "month", "snapshot", "record"]),
          timeZone: z.union([
            z.enum(["account", "utc"]),
            z.object({ fixed: z.string().refine(isTimeZone, "an IANA time zone") }),
          ]),
          cutOf: z.string().optional(),
          capped: z.boolean().optional(),
          measures: z.array(z.string()).optional(),
          timestampColumn: z.string().optional(),
          restateBy: z.string().optional(),
          liveIds: z
            .object({
              everyHours: z.int().min(24),
              list: z.custom<unknown>((v) => typeof v === "function", "a function"),
            })
            .optional(),
          quickWindowDays: z.int().min(1).optional(),
          fullWindowEveryHours: z.int().min(1).max(168).optional(),
          everyHours: z.int().min(1).max(168).optional(),
          readsConfig: z.array(z.string().min(1)).optional(),
          // Up to 20 years, for a stream that re-reads its whole history daily because its API
          // lists no edits or deletions (ADR 0047's reviews), inside ensure_month_partitions' 2000.
          restatementWindowDays: z.int().min(1).max(MAX_WINDOW_DAYS),
          reportingLagDays: z.int().min(0).max(30),
          backfillDays: z.int().min(1).max(MAX_WINDOW_DAYS),
          key: z.array(z.string()).min(1),
        })
        .refine((s) => s.backfillDays >= s.restatementWindowDays, {
          message: "backfillDays must cover restatementWindowDays",
        })
        .refine(
          (s) =>
            s.grain !== "snapshot" || (s.restatementWindowDays === 1 && s.reportingLagDays === 0),
          {
            message:
              "a snapshot stream reads today's value: set restatementWindowDays to 1 and reportingLagDays to 0",
          },
        )
        .refine((s) => (s.grain === "record") === (s.timestampColumn !== undefined), {
          message: "a record stream needs timestampColumn, and only a record stream has one",
        })
        .refine((s) => s.restateBy === undefined || s.grain === "record", {
          message: "only a record stream can restate by group",
        })
        .refine((s) => s.liveIds === undefined || s.restateBy !== undefined, {
          message: "liveIds lists a stream's groups, so it needs restateBy",
        })
        .refine(
          (s) => s.quickWindowDays === undefined || s.quickWindowDays < s.restatementWindowDays,
          { message: "quickWindowDays must be shorter than restatementWindowDays" },
        )
        .refine((s) => s.fullWindowEveryHours === undefined || s.quickWindowDays !== undefined, {
          message: "fullWindowEveryHours needs quickWindowDays",
        })
        .refine((s) => s.everyHours === undefined || s.quickWindowDays === undefined, {
          message: "everyHours reads the full window every time, so it can't have quickWindowDays",
        }),
    )
    .min(1)
    .refine((s) => new Set(s.map((x) => x.name)).size === s.length, "stream names must be unique")
    .superRefine((streams, ctx) => {
      for (const stream of streams) {
        if (stream.cutOf === undefined) continue;
        const base = streams.find((s) => s.name === stream.cutOf);
        const fail = (message: string) => ctx.addIssue({ code: "custom", message });
        if (!base || base === stream) {
          fail(`${stream.name} re-cuts "${stream.cutOf}", which isn't another stream`);
        } else if (base.cutOf !== undefined) {
          fail(`${stream.name} re-cuts ${base.name}, which is itself a re-cut`);
        } else if (!stream.measures || !base.measures) {
          fail(`${stream.name} and ${base.name} must both declare measures`);
        } else {
          const extra = stream.measures.filter((m) => !base.measures?.includes(m));
          if (extra.length > 0) {
            fail(
              `${stream.name} has measures ${base.name} lacks (${extra.join(", ")}): a re-cut ` +
                "with extra measures would be summed with its base",
            );
          }
        }
      }
    }),
});

/** Validates a connector's declarations and returns it unchanged. Throws on a bad definition. */
export function defineConnector<C, K>(
  connector: ConnectorDefinition<C, K>,
): ConnectorDefinition<C, K> {
  const result = metadata.safeParse(connector);
  if (!result.success) {
    throw new Error(`Invalid connector "${connector.id}": ${z.prettifyError(result.error)}`);
  }
  const versions = [connector.api, ...(connector.api.alsoSupported ?? [])].map((v) => v.version);
  if (new Set(versions).size !== versions.length) {
    throw new Error(`Invalid connector "${connector.id}": an API version is listed twice`);
  }
  if ((connector.apiVersionOf !== undefined) !== (connector.api.alsoSupported?.length ?? 0) > 0) {
    throw new Error(
      `Invalid connector "${connector.id}": apiVersionOf and a non-empty api.alsoSupported go together`,
    );
  }
  if (connector.refreshMarginSeconds !== undefined && connector.refresh === undefined) {
    throw new Error(
      `Invalid connector "${connector.id}": refreshMarginSeconds needs a refresh hook`,
    );
  }
  for (const stream of connector.streams) {
    if (stream.name === PICKED_STREAM) {
      throw new Error(
        `Invalid connector "${connector.id}": ${PICKED_STREAM} is the SDK's own stream`,
      );
    }
    if (stream.readsConfig?.includes(PICKS_CONFIG_KEY)) {
      throw new Error(
        `Invalid connector "${connector.id}": ${stream.name} can't read ${PICKS_CONFIG_KEY}, the SDK's own key`,
      );
    }
    const columns =
      stream.rowSchema instanceof z.ZodObject ? Object.keys(stream.rowSchema.shape) : null;
    for (const column of [stream.timestampColumn, stream.restateBy]) {
      if (column !== undefined && columns && !columns.includes(column)) {
        throw new Error(
          `Invalid connector "${connector.id}": ${stream.name} has no column ${column}`,
        );
      }
    }
    for (const measure of stream.measures ?? []) {
      if (columns && !columns.includes(measure)) {
        throw new Error(
          `Invalid connector "${connector.id}": ${stream.name} has no column ${measure}`,
        );
      }
      if (stream.key.includes(measure) || measure === "date") {
        throw new Error(
          `Invalid connector "${connector.id}": ${stream.name} lists ${measure} as both key and measure`,
        );
      }
    }
  }
  if (connector.fields) checkFamilies(connector);
  return connector;
}

/**
 * A connector's field families (ADR 0044): unique ids, each re-cutting one of its own streams that
 * isn't itself a re-cut, all in one time zone (a picked run has one today), and each ranking by
 * one of its standard metrics.
 */
function checkFamilies<C, K>(connector: ConnectorDefinition<C, K>): void {
  const fail = (message: string): never => {
    throw new Error(`Invalid connector "${connector.id}": ${message}`);
  };
  const families = connector.fields?.families ?? [];
  if (families.length === 0) fail("fields needs at least one family");
  const ids = families.map((f) => f.id);
  if (new Set(ids).size !== ids.length) fail("a field family is listed twice");
  const zones = new Set<string>();
  for (const family of families) {
    if (!/^[a-z][a-z0-9_]{0,60}$/.test(family.id))
      fail(`family id "${family.id}" isn't snake_case`);
    const base = connector.streams.find((s) => s.name === family.cutOf);
    if (!base) fail(`family ${family.id} re-cuts "${family.cutOf}", which isn't a stream`);
    else {
      if (base.cutOf !== undefined) fail(`family ${family.id} re-cuts ${base.name}, a re-cut`);
      if (base.grain === "snapshot" || base.grain === "record") {
        fail(`family ${family.id} re-cuts ${base.name}, a ${base.grain} stream`);
      }
      zones.add(JSON.stringify(base.timeZone));
    }
    const metrics = family.standardMetrics.map((m) => m.id);
    if (new Set(metrics).size !== metrics.length) fail(`family ${family.id} lists a metric twice`);
    const keys = family.standardMetrics.flatMap((m) => (m.key === undefined ? [] : [m.key]));
    if (new Set(keys).size !== keys.length)
      fail(`family ${family.id} lands two metrics as one key`);
    const badKey = keys.find((k) => !/^[a-z][a-z0-9_]{0,63}$/.test(k));
    if (badKey !== undefined) fail(`family ${family.id}'s key "${badKey}" isn't a catalog key`);
    if (!metrics.includes(family.rankBy)) {
      fail(`family ${family.id} ranks by ${family.rankBy}, not one of its standard metrics`);
    }
  }
  if (zones.size > 1) fail("every field family's base stream must report in one time zone");
}
