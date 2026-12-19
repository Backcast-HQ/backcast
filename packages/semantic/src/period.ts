/**
 * Measures stored at the platform's own period, never by day (ADR 0002, 0035): reach, and the
 * same period's impressions that frequency divides by it, from `wh.ad_reach`. They're never added
 * up, across periods, campaigns, accounts or platforms: a result row answers only when it covers
 * exactly one stored row, and null otherwise.
 */
import {
  adCampaignDaily,
  adReach,
  socialReach,
  type ScopedTx,
  type SocialReachPeriod,
} from "@backcast/db";
import { and, between, eq, inArray, sql } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";

export type ReachPeriod = "week" | "month";

/** The inputs read at a period, each by its column. */
const PERIOD_INPUTS: Readonly<Record<string, PgColumn>> = {
  reach: adReach.reach,
  reach_impressions: adReach.impressions,
};

/**
 * Organic reach (ADR 0046), from `wh.social_reach`: each row a day, the 7 or 28 days ending on a
 * day, or a calendar month, of one account, dated on its last day. Never added up either.
 */
const SOCIAL_PERIOD_INPUTS: Readonly<Record<string, PgColumn>> = {
  social_reach: socialReach.reach,
};

export const isPeriodInput = (input: string): boolean =>
  Object.hasOwn(PERIOD_INPUTS, input) || Object.hasOwn(SOCIAL_PERIOD_INPUTS, input);

/** Whether a period input is organic reach, read from `wh.social_reach`. */
export const isSocialPeriodInput = (input: string): boolean =>
  Object.hasOwn(SOCIAL_PERIOD_INPUTS, input);

/** The table a period input is read from. */
export const periodTable = (input: string): PgTable =>
  isSocialPeriodInput(input) ? socialReach : adReach;

const DAY_MS = 86_400_000;
const toMs = (day: string) => Date.parse(`${day}T00:00:00Z`);
const toDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The stored period a range is exactly: a Monday-to-Sunday week, or a calendar month. */
export function reachPeriod(range: { from: string; to: string }): ReachPeriod | null {
  const start = new Date(toMs(range.from));
  if (start.getUTCDay() === 1 && toMs(range.to) - toMs(range.from) === 6 * DAY_MS) return "week";
  if (start.getUTCDate() === 1 && range.to === monthEnd(range.from)) return "month";
  return null;
}

function monthEnd(day: string): string {
  const start = new Date(toMs(day));
  return toDay(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
}

/** The stored periods starting on `from`, each with its last day. */
function periodsFrom(from: string): { kind: ReachPeriod; to: string }[] {
  const start = new Date(toMs(from));
  return [
    ...(start.getUTCDay() === 1
      ? [{ kind: "week" as const, to: toDay(toMs(from) + 6 * DAY_MS) }]
      : []),
    ...(start.getUTCDate() === 1 ? [{ kind: "month" as const, to: monthEnd(from) }] : []),
  ];
}

/**
 * The stored period an asked row covers, with the range it stands for. A row is a whole stored
 * period; or the current one, cut at `yesterday` because today isn't over, and asked for whole
 * (`asked` reaches its end): that one answers with reach to date. Where a Monday the 1st starts
 * both a week and a month, the granularity says which; in total, the month.
 */
export function coveredPeriod(
  p: { from: string; to: string },
  opts: { yesterday: string; asked: string; granularity: string },
): { kind: ReachPeriod; to: string } | null {
  const whole = reachPeriod(p);
  if (whole) return { kind: whole, to: p.to };
  if (p.to !== opts.yesterday) return null;
  const current = periodsFrom(p.from).filter((c) => c.to > opts.yesterday && c.to <= opts.asked);
  return (
    current.find((c) => c.kind === opts.granularity) ??
    current.find((c) => c.kind === "month") ??
    current[0] ??
    null
  );
}

/** Where a stored row goes: its group's key, and whether the query's filters keep it. */
export type PlaceRow = (
  connectionId: string,
  campaignId: string | null,
) => { group: string; kept: boolean };

export interface PeriodValues<Period extends string = ReachPeriod> {
  /** group -> period start -> input -> value, for each row that one stored row answers. */
  values: Map<string, Map<string, Record<string, string>>>;
  /** Groups that hold a stored row in some period, so a query only for reach still lists them. */
  groups: Set<string>;
  /** Some result row didn't cover exactly one stored row. */
  refused: boolean;
  /** The periods the brand's connections have rows at, for the warning. */
  stored: Period[];
  /** Reach streams whose rows stop before a period they'd answer: those rows answer nothing. */
  behind: { connectionId: string; stream: string; completeThrough: string }[];
}

/**
 * Each asked period's value from the one stored row it covers. `narrowed` says the query splits
 * or filters by campaign: then only campaign rows answer, since an account's reach covers
 * campaigns a filter leaves out. Otherwise only account rows do, one per result row: an account
 * with campaign rows but none of its own (Google's), or one that ran ads in the period with no
 * reach (Choozle, or Google's search campaigns), leaves the row unanswered rather than read as
 * the other account's alone. `synced` is how far each connection's reach stream for each period
 * has run (`sync_state`): a row of a closed period it hasn't run past is still to date, not the
 * period's.
 */
export async function readPeriodValues(
  tx: ScopedTx,
  opts: {
    connectionIds: readonly string[];
    inputs: readonly string[];
    asked: readonly { from: string; to: string }[];
    covered: (p: { from: string; to: string }) => { kind: ReachPeriod; to: string } | null;
    narrowed: boolean;
    place: PlaceRow;
    synced: readonly {
      connectionId: string;
      stream: string;
      period: ReachPeriod;
      completeThrough: string;
    }[];
  },
): Promise<PeriodValues> {
  const out: PeriodValues = {
    values: new Map(),
    groups: new Set(),
    refused: false,
    stored: [],
    behind: [],
  };
  if (opts.connectionIds.length === 0 || opts.inputs.length === 0) return out;
  const ids = [...opts.connectionIds];
  const stored = await tx
    .selectDistinct({ period: adReach.period })
    .from(adReach)
    .where(inArray(adReach.connectionId, ids));
  out.stored = stored.map((s) => s.period).sort() as ReachPeriod[];
  if (out.stored.length === 0) return out;

  // kind -> start -> the asked row's last day
  const wanted = new Map<ReachPeriod, Map<string, string>>();
  for (const p of opts.asked) {
    const covered = opts.covered(p);
    if (covered === null || !out.stored.includes(covered.kind)) {
      out.refused = true;
      continue;
    }
    const starts = wanted.get(covered.kind) ?? new Map<string, string>();
    wanted.set(covered.kind, starts.set(p.from, p.to));
  }
  if (wanted.size === 0) return out;
  // The days each connection ran ads, so an account with ads and no reach row is seen.
  const ran = new Map<string, Set<string>>();
  if (!opts.narrowed) {
    const all = [...wanted.values()].flatMap((m) => [...m]);
    const from = all.map(([f]) => f).sort()[0] ?? "";
    const to =
      all
        .map(([, t]) => t)
        .sort()
        .at(-1) ?? "";
    const days = await tx
      .selectDistinct({ connectionId: adCampaignDaily.connectionId, day: adCampaignDaily.date })
      .from(adCampaignDaily)
      .where(
        and(inArray(adCampaignDaily.connectionId, ids), between(adCampaignDaily.date, from, to)),
      );
    for (const d of days)
      ran.set(d.connectionId, (ran.get(d.connectionId) ?? new Set()).add(d.day));
  }
  const syncedThrough = new Map(
    opts.synced.map((s) => [`${s.connectionId}/${s.period}`, s] as const),
  );
  const behind = new Map<string, PeriodValues["behind"][number]>();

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
          inArray(adReach.date, [...starts.keys()]),
        ),
      );
    type Row = (typeof rows)[number];
    // start -> connections with an account row
    const accounts = new Map<string, Set<string>>();
    for (const r of rows) {
      if (r.campaignId !== null) continue;
      accounts.set(r.start, (accounts.get(r.start) ?? new Set<string>()).add(r.connectionId));
    }
    // start -> group -> the rows it holds, or "blocked" where it can't answer
    const held = new Map<string, Map<string, Row[] | "blocked">>();
    const hold = (start: string, group: string, row: Row | "blocked") => {
      out.groups.add(group);
      const groups = held.get(start) ?? new Map<string, Row[] | "blocked">();
      held.set(start, groups);
      const list = groups.get(group);
      if (list === "blocked") return;
      groups.set(group, row === "blocked" ? "blocked" : [...(list ?? []), row]);
    };
    for (const r of rows) {
      const isAccount = r.campaignId === null;
      if (opts.narrowed && isAccount) continue;
      if (!opts.narrowed && !isAccount && accounts.get(r.start)?.has(r.connectionId)) continue;
      const placed = opts.place(r.connectionId, r.campaignId);
      if (!placed.kept) continue;
      const through = syncedThrough.get(`${r.connectionId}/${kind}`);
      const end = starts.get(r.start) ?? r.start;
      if (through && through.completeThrough < end) {
        behind.set(`${r.connectionId}/${through.stream}`, through);
        hold(r.start, placed.group, "blocked");
        continue;
      }
      // Campaign rows of an account without its own row: their sum isn't the account's reach.
      hold(r.start, placed.group, !opts.narrowed && !isAccount ? "blocked" : r);
    }
    // An account that ran ads in the period with no reach row of its own.
    for (const [start, end] of starts) {
      for (const [connectionId, days] of ran) {
        if (accounts.get(start)?.has(connectionId)) continue;
        if (![...days].some((d) => d >= start && d <= end)) continue;
        const placed = opts.place(connectionId, null);
        if (placed.kept) hold(start, placed.group, "blocked");
      }
    }
    for (const [start, groups] of held) {
      for (const [group, list] of groups) {
        if (list === "blocked" || list.length !== 1) {
          out.refused = true;
          continue;
        }
        const [row] = list as [Row];
        const values = Object.fromEntries(
          opts.inputs.map((i) => [i, String((row as Record<string, unknown>)[i])]),
        );
        const byStart = out.values.get(group) ?? new Map<string, Record<string, string>>();
        out.values.set(group, byStart.set(start, values));
      }
    }
  }
  out.behind = [...behind.values()];
  return out;
}

const DAYS_IN: Record<Exclude<SocialReachPeriod, "month">, number> = {
  day: 1,
  week: 7,
  days_28: 28,
};

/**
 * The stored social reach periods an asked row could be, each ending on its last day: one day, 7
 * or 28 days, or a calendar month. February 1 to 28 is both 28 days and a month: a Page stores the
 * one and an Instagram account the other, so both are tried, the granularity's first.
 */
export function socialPeriods(
  p: { from: string; to: string },
  granularity: string,
): SocialReachPeriod[] {
  const days = (toMs(p.to) - toMs(p.from)) / DAY_MS + 1;
  const out: SocialReachPeriod[] = [];
  for (const [kind, n] of Object.entries(DAYS_IN) as [SocialReachPeriod, number][]) {
    if (days === n) out.push(kind);
  }
  if (new Date(toMs(p.from)).getUTCDate() === 1 && p.to === monthEnd(p.from)) {
    if (granularity === "month") out.unshift("month");
    else out.push("month");
  }
  return out;
}

/**
 * Each asked row's organic reach from the one stored row it covers (ADR 0046): a row answers only
 * where, of the connections placed in its group, exactly one account has a row for the period it
 * is (a day, the 7 or 28 days ending on its last day, or its calendar month). Two accounts, or a
 * range that is no stored period, leave it null and refused; a period with no row is no data.
 * Social reach carries no campaign, so a query split or filtered by one (`narrowed`) answers
 * nothing from it.
 */
export async function readSocialPeriodValues(
  tx: ScopedTx,
  opts: {
    connectionIds: readonly string[];
    inputs: readonly string[];
    asked: readonly { from: string; to: string }[];
    granularity: string;
    narrowed: boolean;
    place: PlaceRow;
  },
): Promise<PeriodValues<SocialReachPeriod>> {
  const out: PeriodValues<SocialReachPeriod> = {
    values: new Map(),
    groups: new Set(),
    refused: false,
    stored: [],
    behind: [],
  };
  if (opts.connectionIds.length === 0 || opts.inputs.length === 0) return out;
  const ids = [...opts.connectionIds];
  const stored = await tx
    .selectDistinct({ period: socialReach.period })
    .from(socialReach)
    .where(inArray(socialReach.connectionId, ids));
  const order = ["day", "week", "days_28", "month"];
  out.stored = stored.map((s) => s.period).sort((a, b) => order.indexOf(a) - order.indexOf(b));
  if (out.stored.length === 0) return out;
  if (opts.narrowed) {
    out.refused = true;
    return out;
  }
  // Each asked row's candidate periods, by its last day.
  const candidates = opts.asked.map((p) => ({
    p,
    kinds: socialPeriods(p, opts.granularity).filter((k) => out.stored.includes(k)),
  }));
  if (candidates.some((c) => c.kinds.length === 0)) out.refused = true;
  const pairs = candidates.flatMap((c) => c.kinds.map((k) => sql`(${k}, ${c.p.to}::date)`));
  if (pairs.length === 0) return out;
  const columns = Object.fromEntries(
    opts.inputs.map((i) => [i, SOCIAL_PERIOD_INPUTS[i] as PgColumn]),
  );
  const rows = await tx
    .select({
      connectionId: socialReach.connectionId,
      accountId: socialReach.accountId,
      period: socialReach.period,
      end: socialReach.date,
      ...columns,
    })
    .from(socialReach)
    .where(
      and(
        inArray(socialReach.connectionId, ids),
        sql`(${socialReach.period}, ${socialReach.date}) in (${sql.join(pairs, sql`, `)})`,
      ),
    );
  type Row = (typeof rows)[number];
  for (const { p, kinds } of candidates) {
    if (kinds.length === 0) continue;
    // group -> the one row it holds, per connection the first candidate kind it stores
    const held = new Map<string, Row[]>();
    const byConnection = new Map<string, Row[]>();
    for (const r of rows) {
      if (r.end !== p.to || !kinds.includes(r.period)) continue;
      byConnection.set(r.connectionId, [...(byConnection.get(r.connectionId) ?? []), r]);
    }
    for (const [connectionId, list] of byConnection) {
      const kind = kinds.find((k) => list.some((r) => r.period === k));
      const placed = opts.place(connectionId, null);
      if (!placed.kept) continue;
      out.groups.add(placed.group);
      const own = list.filter((r) => r.period === kind);
      held.set(placed.group, [...(held.get(placed.group) ?? []), ...own]);
    }
    for (const [group, list] of held) {
      // Two accounts' reach is never added: the row has no value.
      if (list.length !== 1) {
        out.refused = true;
        continue;
      }
      const [row] = list as [Row];
      const values = Object.fromEntries(
        opts.inputs.map((i) => [i, String((row as Record<string, unknown>)[i])]),
      );
      const byStart = out.values.get(group) ?? new Map<string, Record<string, string>>();
      out.values.set(group, byStart.set(p.from, values));
    }
  }
  return out;
}
