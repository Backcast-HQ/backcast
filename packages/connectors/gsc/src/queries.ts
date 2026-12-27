// Search Console's average position as an exact decimal, and the per-day cap on query rows.
import { PermanentError } from "@backcast/connectors-sdk";

/**
 * A JSON number from the API as an exact decimal string. Search Console sends position as a
 * double; its shortest text form is the value it meant, so this reads that text, moving the point
 * for exponent forms rather than doing float arithmetic.
 */
export function numberToDecimal(value: number): string {
  if (!Number.isFinite(value)) throw new PermanentError(`Search Console sent ${value}`);
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(String(value));
  if (!match) throw new PermanentError(`Search Console sent ${value}`);
  const [, sign = "", whole = "", fraction = "", exp = "0"] = match;
  const digits = whole + fraction;
  const point = whole.length + Number(exp);
  const padded = point <= 0 ? "0".repeat(1 - point) + digits : digits.padEnd(point, "0");
  const at = Math.max(point, 1);
  const int = padded.slice(0, at).replace(/^0+(?=\d)/, "");
  const frac = padded.slice(at).replace(/(?<!0)0+$/, "");
  const out = frac ? `${int}.${frac}` : int;
  return sign && /[1-9]/.test(out) ? `-${out}` : out;
}

function scaled(value: string): { n: bigint; scale: number } {
  const [int = "0", frac = ""] = value.split(".");
  return { n: BigInt(int + frac), scale: frac.length };
}

/**
 * The impression-weighted average position of several rows: sum(position x impressions) over
 * sum(impressions). The warehouse multiplies it back by impressions, so it's rounded at a scale
 * where that product is still exact to the warehouse's six decimal places.
 */
export function weightedPosition(rows: readonly { position: string; impressions: number }[]) {
  const impressions = rows.reduce((sum, r) => sum + BigInt(r.impressions), 0n);
  if (impressions === 0n) return "0";
  const parts = rows.map((r) => ({ ...scaled(r.position), impressions: BigInt(r.impressions) }));
  const scale = Math.max(...parts.map((p) => p.scale));
  const sum = parts.reduce(
    (total, p) => total + p.n * 10n ** BigInt(scale - p.scale) * p.impressions,
    0n,
  );
  const digits = 7 + impressions.toString().length;
  const numerator = sum * 10n ** BigInt(digits);
  const denominator = impressions * 10n ** BigInt(scale);
  const q = (2n * numerator + denominator) / (2n * denominator); // half up; all positive
  const text = q.toString().padStart(digits + 1, "0");
  const int = text.slice(0, -digits);
  const frac = text.slice(-digits).replace(/(?<!0)0+$/, "");
  return frac ? `${int}.${frac}` : int;
}

/**
 * Query rows kept per day. The query report is huge (a busy site has tens of thousands of queries
 * a day) and nobody reads its long tail, but its totals must still add up, so the tail is folded
 * into one `(other)` row per day rather than dropped. A query is kept on the days it ranks and
 * folded on the days it doesn't, so per-query impressions are complete only for the head. Site
 * totals come from the device stream, which Search Console doesn't cap or anonymize.
 */
export const DEFAULT_QUERY_ROWS_PER_DAY = 500;

export const OTHER = "(other)";

/** The longest query text kept as its own row. */
export const MAX_QUERY_LENGTH = 1000;

/**
 * A query the warehouse can key a row on. An empty or overlong query is folded into `(other)`
 * rather than failing the day.
 */
const storable = (row: QueryRow) => row.query.length > 0 && row.query.length <= MAX_QUERY_LENGTH;

export interface QueryRow {
  date: string;
  query: string;
  clicks: number;
  impressions: number;
  position: string;
}

export interface CappedRow extends QueryRow {
  kind: "query" | "other";
}

/**
 * Keeps each day's top `limit` queries by clicks and the top `limit` by impressions, and folds the
 * rest into one `(other)` row. Ranking by both keeps a branded query with many clicks and few
 * impressions as well as a query with impressions and no clicks. Only queries with some of a
 * measure rank on it, so ties at zero keep nothing. Clicks, impressions and position times impressions add up
 * to exactly what Search Console reported.
 */
export function capQueries(rows: readonly QueryRow[], limit: number): CappedRow[] {
  const byDate = new Map<string, QueryRow[]>();
  for (const row of rows) {
    const day = byDate.get(row.date);
    if (day) day.push(row);
    else byDate.set(row.date, [row]);
  }

  const out: CappedRow[] = [];
  for (const [date, day] of byDate) {
    if (day.length <= limit && day.every(storable)) {
      out.push(...day.map((r) => ({ ...r, kind: "query" as const })));
      continue;
    }
    const keep = new Set<QueryRow>();
    for (const measure of ["clicks", "impressions"] as const) {
      const ranked = day
        .filter((r) => r[measure] > 0 && storable(r))
        .sort((a, b) => b[measure] - a[measure]);
      for (const row of ranked.slice(0, limit)) keep.add(row);
    }
    // In the order Search Console sent them, so runs are stable.
    const tail = day.filter((r) => !keep.has(r));
    out.push(...day.filter((r) => keep.has(r)).map((r) => ({ ...r, kind: "query" as const })));
    if (tail.length === 0) continue;
    out.push({
      date,
      kind: "other",
      query: OTHER,
      clicks: tail.reduce((sum, r) => sum + r.clicks, 0),
      impressions: tail.reduce((sum, r) => sum + r.impressions, 0),
      position: weightedPosition(tail),
    });
  }
  return out;
}
