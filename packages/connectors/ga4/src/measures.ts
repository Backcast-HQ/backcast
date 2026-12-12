// The base report's measures, shared by every re-cut that carries them (ADR 0033), and the
// helpers the high-cardinality re-cuts use: paths without query strings, and a per-day cap.
import { decimalString } from "@backcast/connectors-sdk";
import { z } from "zod";
import { addDecimal, toCount, type ReportRow } from "./report.ts";

const count = z.int().nonnegative();

/** GA4's base metrics, in the order they're requested: ten in the first request, two in the next. */
export const BASE_METRICS = [
  "sessions",
  "engagedSessions",
  "screenPageViews",
  "keyEvents",
  "totalRevenue",
  "userEngagementDuration",
  "newUsers",
  "eventCount",
  "addToCarts",
  "checkouts",
  "ecommercePurchases",
  "purchaseRevenue",
] as const;

/** The base measures as a stream row carries them. */
export const baseMeasures = {
  sessions: count,
  engagedSessions: count,
  screenPageViews: count,
  /** Every key event together; fractional when a key event counts by value. */
  keyEvents: decimalString,
  /** In the property's currency; negative on a day refunds outweigh sales. */
  totalRevenue: decimalString,
  /** userEngagementDuration, in seconds. */
  userEngagementSeconds: count,
  /** First visits: they add up across days and groups. */
  newUsers: count,
  /** Every event, automatic ones included. */
  eventCount: count,
  addToCarts: count,
  checkouts: count,
  /** ecommercePurchases: purchase events. */
  purchases: count,
  /** purchaseRevenue, in the property's currency, net of GA4's refunds. */
  purchaseRevenue: decimalString,
  currency: z.string().regex(/^[A-Z]{3}$/),
};
export type BaseMeasures = { [K in keyof typeof baseMeasures]: z.infer<(typeof baseMeasures)[K]> };

/** The base measures of one joined report row. */
export function measuresOf(r: ReportRow, currency: string): BaseMeasures {
  const n = (metric: string) => toCount(r.metrics[metric] ?? "0", metric);
  return {
    sessions: n("sessions"),
    engagedSessions: n("engagedSessions"),
    screenPageViews: n("screenPageViews"),
    keyEvents: r.metrics.keyEvents ?? "0",
    totalRevenue: r.metrics.totalRevenue ?? "0",
    userEngagementSeconds: n("userEngagementDuration"),
    newUsers: n("newUsers"),
    eventCount: n("eventCount"),
    addToCarts: n("addToCarts"),
    checkouts: n("checkouts"),
    purchases: n("ecommercePurchases"),
    purchaseRevenue: r.metrics.purchaseRevenue ?? "0",
    currency,
  };
}

/** The longest path kept; a longer one is cut here. */
export const MAX_PATH = 500;

/**
 * Path segments after which a store puts a secret or a customer's own id: Shopify's password reset
 * and account activation links (`/account/reset/<customer id>/<token>`), multipass logins, gift
 * cards, discount links (a code can be single-use), order status pages
 * (`/<shop id>/orders/<token>`) and checkouts (`/checkouts/cn/<token>`).
 */
const SECRET_AFTER = new Set([
  "reset",
  "activate",
  "multipass",
  "orders",
  "checkouts",
  "cn",
  "c",
  "invoices",
  "gift_cards",
  "discount",
]);
/** Of those, the ones whose very next segment is always the secret (or a single-use code). */
const SECRET_NEXT = new Set(["multipass", "cn", "c", "gift_cards", "discount"]);

/** A segment that is an id or a token: a long run of digits, or long and digit-heavy (hex, base64). */
function looksSecret(segment: string): boolean {
  if (/^\d{5,}$/.test(segment)) return true;
  if (segment.length < 16 || !/^[A-Za-z0-9_.~-]+$/.test(segment)) return false;
  const digits = segment.replace(/\D/g, "").length;
  return digits / segment.length >= 0.25;
}

/**
 * A page path as the warehouse keeps it (ADR 0033): never a query string or fragment, which can
 * carry an email address or a token, and never a secret or a customer's id in the path itself.
 * Such a segment reads `:id`, so the pages it was on still group together ("/account/reset/:id/:id").
 * Trimmed and at most MAX_PATH characters. Nothing left is "(not set)".
 */
export function cleanPath(value: string | undefined): string {
  const bare = (value ?? "").split(/[?#]/, 1)[0]?.trim() ?? "";
  const segments = bare.split("/");
  const cleaned = segments.map((segment, i) => {
    if (segment === "") return segment;
    const previous = (segments[i - 1] ?? "").toLowerCase();
    if (SECRET_NEXT.has(previous)) return ":id";
    const after = SECRET_AFTER.has(previous);
    const afterTwo = SECRET_AFTER.has((segments[i - 2] ?? "").toLowerCase());
    // A segment right after a secret-bearing one, or the second after it (reset/<id>/<token>),
    // that has a digit in it is an id or token, never a page name.
    if ((after || afterTwo) && /\d/.test(segment)) return ":id";
    return looksSecret(segment) ? ":id" : segment;
  });
  const path = cleaned.join("/").slice(0, MAX_PATH);
  return path === "" ? "(not set)" : path;
}

/** The rows a high-cardinality re-cut keeps per day; the rest are folded into one row. */
export const DAILY_CAP = 2000;

/** The value a folded row carries in place of its path or name. */
export const FOLDED = "(other)";

/**
 * Keeps each day's `cap` rows with the most `rankBy` (ties by key, so a rerun keeps the same
 * ones) and folds the rest into one row per day and remaining dimensions (channel group), its
 * `dimension` (or each of several, as an item's id, name, brand and category) set to FOLDED and
 * `folded` true. GA4's own "(other)" row, which it folds past its cardinality limit, is folded the
 * same way. Metrics are summed exactly.
 */
export function foldTail(
  rows: readonly ReportRow[],
  dimension: string | readonly string[],
  rankBy: string,
  cap = DAILY_CAP,
): (ReportRow & { folded: boolean })[] {
  const dims: readonly string[] = typeof dimension === "string" ? [dimension] : dimension;
  const first = dims[0] ?? "";
  const isOther = (r: ReportRow) => r.dimensions[first] === FOLDED;
  const byDay = new Map<string, ReportRow[]>();
  for (const r of rows) {
    const day = byDay.get(r.date);
    if (day) day.push(r);
    else byDay.set(r.date, [r]);
  }
  const out: (ReportRow & { folded: boolean })[] = [];
  for (const day of byDay.values()) {
    const real = day.filter((r) => !isOther(r));
    real.sort(
      (a, b) =>
        Number(b.metrics[rankBy] ?? "0") - Number(a.metrics[rankBy] ?? "0") ||
        keyOf(a).localeCompare(keyOf(b)),
    );
    for (const r of real.slice(0, cap)) out.push({ ...r, folded: false });
    const tail = [...real.slice(cap), ...day.filter(isOther)];
    const folded = new Map<string, ReportRow & { folded: boolean }>();
    for (const r of tail) {
      const dimensions = { ...r.dimensions, ...Object.fromEntries(dims.map((d) => [d, FOLDED])) };
      const key = JSON.stringify(Object.entries(dimensions).sort());
      const into = folded.get(key);
      if (!into) {
        folded.set(key, { ...r, dimensions, metrics: { ...r.metrics }, folded: true });
        continue;
      }
      for (const [name, value] of Object.entries(r.metrics)) {
        into.metrics[name] = addDecimal(into.metrics[name] ?? "0", value);
      }
    }
    out.push(...folded.values());
  }
  return out;
}

function keyOf(r: ReportRow): string {
  return JSON.stringify(Object.entries(r.dimensions).sort());
}
