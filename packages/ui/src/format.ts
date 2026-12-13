// Numbers for people: one place that turns the semantic layer's exact decimal strings into text,
// for tiles, tables and chart tooltips alike. The currency and locale are always passed in, never
// assumed. Display only: never compute with what these return.

/** The catalog's units (`MetricUnit` in @backcast/semantic). */
export type ValueUnit = "count" | "currency" | "percent" | "ratio" | "seconds";

export interface FormatOptions {
  unit: ValueUnit;
  /** ISO 4217 code, for currency values. */
  currency: string;
  /** BCP 47 tag; the runtime's default when absent. */
  locale?: string | undefined;
  /** Short forms ($1.5K) for axis labels, so every tick on an axis reads the same way. */
  compact?: boolean | undefined;
  /** Exactly this many decimals (0 to 4), in place of the unit's own. */
  decimals?: number | undefined;
  /**
   * The platform estimates what the value is out of (Google's search impression share, ADR 0035):
   * shown with "≈" before it, so it never reads as exact.
   */
  approximate?: boolean | undefined;
}

/** The value as text, or null when there's no value to show (no data). */
export function formatValue(value: string | number | null, opts: FormatOptions): string | null {
  const text = formatExact(value, opts);
  return text !== null && opts.approximate ? `≈${text}` : text;
}

function formatExact(value: string | number | null, opts: FormatOptions): string | null {
  if (value === null) return null;
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return null;
  const { locale } = opts;
  // A set number of decimals: both bounds, so 2.5 with two reads 2.50.
  const fixed =
    opts.decimals === undefined
      ? undefined
      : { minimumFractionDigits: opts.decimals, maximumFractionDigits: opts.decimals };
  if (opts.compact && (opts.unit === "currency" || opts.unit === "count")) {
    return new Intl.NumberFormat(locale, {
      notation: "compact",
      // Both bounds, explicitly: runtimes differ on the currency default for the minimum. A
      // count under a thousand is whole (a platform's modeled conversions can be fractional);
      // past it the decimal belongs to the short form (1.5K).
      minimumFractionDigits: 0,
      maximumFractionDigits: opts.unit === "count" && Math.abs(n) < 1000 ? 0 : 1,
      ...fixed,
      ...(opts.unit === "currency" ? { style: "currency", currency: opts.currency } : {}),
    }).format(n);
  }
  switch (opts.unit) {
    case "currency": {
      const whole = Math.abs(n) >= 1000;
      return new Intl.NumberFormat(locale, {
        style: "currency",
        currency: opts.currency,
        minimumFractionDigits: whole ? 0 : 2,
        maximumFractionDigits: whole ? 0 : 2,
        ...fixed,
      }).format(n);
    }
    case "percent":
      // The catalog's percentages are already scaled to 100.
      return new Intl.NumberFormat(locale, {
        style: "percent",
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
        ...fixed,
      }).format(n / 100);
    case "ratio":
      return `${new Intl.NumberFormat(locale, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
        ...fixed,
      }).format(n)}×`;
    case "count":
      return new Intl.NumberFormat(locale, { maximumFractionDigits: 0, ...fixed }).format(n);
    case "seconds":
      return formatDuration(n, locale);
  }
}

/** A duration in seconds as minutes and seconds ("1m 05s"), or seconds alone under a minute. */
export function formatDuration(seconds: number, locale?: string): string {
  const whole = Math.round(Math.abs(seconds));
  const sign = seconds < 0 && whole > 0 ? "-" : "";
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  if (m === 0) return `${sign}${s}s`;
  const minutes = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(m);
  return `${sign}${minutes}m ${String(s).padStart(2, "0")}s`;
}

/** The relative change from `previous` to `current`, as a fraction; null without both or from 0. */
export function relativeChange(
  current: string | number | null,
  previous: string | number | null,
): number | null {
  if (current === null || previous === null) return null;
  const c = Number(current);
  const p = Number(previous);
  if (!Number.isFinite(c) || !Number.isFinite(p) || p === 0) return null;
  return (c - p) / Math.abs(p);
}

/** A fraction as a signless percentage, for a change shown beside an up or down icon. */
export function formatChange(change: number, locale?: string): string {
  return new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: Math.abs(change) < 0.1 ? 1 : 0,
  }).format(Math.abs(change));
}
