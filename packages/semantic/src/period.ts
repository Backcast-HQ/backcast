/**
 * Measures stored at the platform's own period, never by day (ADR 0002, 0035): reach, and the
 * same period's impressions that frequency divides by it, from `wh.ad_reach`. They're never added
 * up, across periods, campaigns, accounts or platforms: a result row answers only when it covers
 * exactly one stored row, and null otherwise.
 */
import { adReach, type ScopedTx } from "@backcast/db";
import { and, eq, inArray } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

export type StoredPeriod = "week" | "month";

/** The inputs read at a period, each by its column. */
const PERIOD_INPUTS: Readonly<Record<string, PgColumn>> = {
  reach: adReach.reach,
  reach_impressions: adReach.impressions,
};

export const isPeriodInput = (input: string): boolean => Object.hasOwn(PERIOD_INPUTS, input);

const DAY_MS = 86_400_000;
const toMs = (day: string) => Date.parse(`${day}T00:00:00Z`);
const toDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The stored period a range is exactly: a Monday-to-Sunday week, or a calendar month. */
export function storedPeriod(range: { from: string; to: string }): StoredPeriod | null {
  const start = new Date(toMs(range.from));
  if (start.getUTCDay() === 1 && toMs(range.to) - toMs(range.from) === 6 * DAY_MS) return "week";
  const monthEnd = toDay(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
  if (start.getUTCDate() === 1 && range.to === monthEnd) return "month";
  return null;
}

/** Where a stored row goes: its group's key, and whether the query's filters keep it. */
export type PlaceRow = (
  connectionId: string,
  campaignId: string | null,
) => { group: string; kept: boolean };

export interface PeriodValues {
  /** group -> period start -> input -> value, for each row that one stored row answers. */
  values: Map<string, Map<string, Record<string, string>>>;
  /** Groups that hold a stored row in some period, so a query only for reach still lists them. */
  groups: Set<string>;
  /** Some result row held more than one stored row, or wasn't a stored period. */
  refused: boolean;
  /** The periods the brand's connections have rows at, for the warning. */
  stored: StoredPeriod[];
}

/**
 * Each asked period's value from the one stored row it covers. `intended` is each asked period's
 * full range before the last complete day cut it: the current week or month, asked for whole,
 * answers with reach to date. `narrowed` says the query splits or filters by campaign: then only
 * campaign rows answer, since an account's reach covers campaigns a filter leaves out; otherwise
 * only account rows do, and an account with none (Google's) can't answer at all.
 */
export async function readPeriodValues(
  tx: ScopedTx,
  opts: {
    connectionIds: readonly string[];
    inputs: readonly string[];
    asked: readonly { from: string; to: string }[];
    intended: ReadonlyMap<string, string>;
    narrowed: boolean;
    place: PlaceRow;
  },
): Promise<PeriodValues> {
  const out: PeriodValues = { values: new Map(), groups: new Set(), refused: false, stored: [] };
  if (opts.connectionIds.length === 0 || opts.inputs.length === 0) return out;
  const ids = [...opts.connectionIds];
  const stored = await tx
    .selectDistinct({ period: adReach.period })
    .from(adReach)
    .where(inArray(adReach.connectionId, ids));
  out.stored = stored.map((s) => s.period).sort() as StoredPeriod[];
  if (out.stored.length === 0) return out;

  const wanted = new Map<StoredPeriod, string[]>();
  const kindOf = new Map<string, StoredPeriod>();
  for (const p of opts.asked) {
    const kind = storedPeriod({ from: p.from, to: opts.intended.get(p.from) ?? p.to });
    if (kind === null) {
      out.refused = true;
      continue;
    }
    kindOf.set(p.from, kind);
    wanted.set(kind, [...(wanted.get(kind) ?? []), p.from]);
  }
  const columns = Object.fromEntries(opts.inputs.map((i) => [i, PERIOD_INPUTS[i] as PgColumn]));
  for (const [kind, starts] of wanted) {
    const rows = await tx
      .select({
        connectionId: adReach.connectionId,
        campaignId: adReach.campaignId,
        start: adReach.date,
        ...columns,
      })
      .from(adReach)
      .where(
        and(
          inArray(adReach.connectionId, ids),
          eq(adReach.period, kind),
          inArray(adReach.date, starts),
        ),
      );
    // start -> connections with an account row
    const accounts = new Map<string, Set<string>>();
    for (const r of rows) {
      if (r.campaignId !== null) continue;
      accounts.set(r.start, (accounts.get(r.start) ?? new Set<string>()).add(r.connectionId));
    }
    // start -> group -> the rows it holds, or "blocked" where an account has no row of its own
    const held = new Map<string, Map<string, (typeof rows)[number][] | "blocked">>();
    for (const r of rows) {
      const isAccount = r.campaignId === null;
      if (opts.narrowed && isAccount) continue;
      if (!opts.narrowed && !isAccount && accounts.get(r.start)?.has(r.connectionId)) continue;
      const placed = opts.place(r.connectionId, r.campaignId);
      if (!placed.kept) continue;
      out.groups.add(placed.group);
      const groups = held.get(r.start) ?? new Map<string, (typeof rows)[number][] | "blocked">();
      held.set(r.start, groups);
      const list = groups.get(placed.group);
      if (list === "blocked") continue;
      // Campaign rows of an account without its own row: their sum isn't the account's reach.
      if (!opts.narrowed && !isAccount) groups.set(placed.group, "blocked");
      else groups.set(placed.group, [...(list ?? []), r]);
    }
    for (const [start, groups] of held) {
      for (const [group, list] of groups) {
        if (list === "blocked" || list.length !== 1) {
          out.refused = true;
          continue;
        }
        const [row] = list as [(typeof rows)[number]];
        const values = Object.fromEntries(
          opts.inputs.map((i) => [i, String((row as Record<string, unknown>)[i])]),
        );
        const byStart = out.values.get(group) ?? new Map<string, Record<string, string>>();
        out.values.set(group, byStart.set(start, values));
      }
    }
  }
  return out;
}
