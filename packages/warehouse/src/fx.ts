// Daily FX reference rates (ADR 0002): the ECB's euro rates, one row per calendar day, with the
// last published rate carried over weekends and holidays. Shared by every workspace.

export const ECB_SOURCE = "ecb";
/**
 * A day with no publication of its own (a weekend, a holiday, or today before the ECB publishes)
 * carries the last rate under this source, so it can be told apart and is replaced once the ECB
 * publishes that day.
 */
export const ECB_CARRIED_SOURCE = "ecb:carried";
export const ECB_BASE = "EUR";
const ECB = "https://www.ecb.europa.eu/stats/eurofxref";
/** The last 90 publishing days: enough for the daily run. */
export const ECB_RECENT_URL = `${ECB}/eurofxref-hist-90d.xml`;
/** Every rate since 1999, for the first run or after a long gap. */
export const ECB_HISTORY_URL = `${ECB}/eurofxref-hist.xml`;

/**
 * A rate is carried forward at most this many days. A currency the ECB stops publishing (it
 * suspended the rouble in 2022) then stops having rates instead of keeping a stale one forever.
 */
export const MAX_CARRY_DAYS = 7;

export interface PublishedRate {
  date: string;
  quote: string;
  /** Units of quote per euro, as the ECB prints it. */
  rate: string;
}

export interface FxRow {
  date: string;
  base: string;
  quote: string;
  rate: string;
  source: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A real calendar day: Date.parse alone accepts 2026-02-30. */
const isDay = (s: string) => {
  const ms = Date.parse(`${s}T00:00:00Z`);
  return DAY.test(s) && !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(s);
};
const CURRENCY = /^[A-Z]{3}$/;
const RATE = /^\d{1,10}(\.\d{1,10})?$/;

/**
 * Reads the ECB's euro reference rates XML (`<Cube time="…"><Cube currency="…" rate="…"/>`).
 * Throws on anything else, so a changed or truncated file never writes partial rates.
 */
export function parseEcbRates(xml: string): PublishedRate[] {
  if (!xml.includes("eurofxref") || !/<\/(?:gesmes:)?Envelope>\s*$/.test(xml)) {
    throw new Error("not a complete ECB reference rates file");
  }
  const rates: PublishedRate[] = [];
  const days = xml.matchAll(/<Cube\s+time=['"]([^'"]+)['"]\s*>([\s\S]*?)<\/Cube>/g);
  for (const [, date, body] of days) {
    if (!date || !isDay(date)) {
      throw new Error(`ECB file has a bad date: ${String(date).slice(0, 20)}`);
    }
    for (const [, quote, rate] of (body ?? "").matchAll(
      /<Cube\s+currency=['"]([^'"]+)['"]\s+rate=['"]([^'"]+)['"]\s*\/>/g,
    )) {
      if (!quote || !CURRENCY.test(quote) || !rate || !RATE.test(rate) || Number(rate) <= 0) {
        throw new Error(`ECB file has a bad rate on ${date}`);
      }
      rates.push({ date, quote, rate });
    }
  }
  // An entry the patterns above didn't match (attributes reordered or added) is a changed format:
  // refuse it rather than silently drop a currency.
  const dayTags = xml.match(/<Cube\b[^>]*\btime=/g)?.length ?? 0;
  const rateTags = xml.match(/<Cube\b[^>]*\bcurrency=/g)?.length ?? 0;
  const parsedDays = new Set(rates.map((r) => r.date)).size;
  if (dayTags !== parsedDays || rateTags !== rates.length) {
    throw new Error("ECB file has entries in an unexpected format");
  }
  if (rates.length === 0) throw new Error("ECB file has no rates");
  return rates;
}

const toMs = (day: string) => Date.parse(`${day}T00:00:00Z`);
const toDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const DAY_MS = 86_400_000;

/**
 * One row per currency per calendar day from `from` through `through`: the rate published that
 * day (source `ecb`), or the latest one before it if at most MAX_CARRY_DAYS old (`ecb:carried`). Days before a currency's
 * first published rate get nothing.
 */
export function fillDays(
  published: readonly PublishedRate[],
  from: string,
  through: string,
): FxRow[] {
  const byQuote = new Map<string, Map<string, string>>();
  for (const r of published) {
    const days = byQuote.get(r.quote) ?? new Map<string, string>();
    byQuote.set(r.quote, days);
    days.set(r.date, r.rate);
  }
  const rows: FxRow[] = [];
  for (const [quote, days] of [...byQuote].sort(([a], [b]) => a.localeCompare(b))) {
    const sorted = [...days.keys()].sort();
    // Start early enough to pick up the rate carried into `from`.
    let i = 0;
    let last: { date: string; rate: string } | undefined;
    for (let ms = toMs(from) - MAX_CARRY_DAYS * DAY_MS; ms <= toMs(through); ms += DAY_MS) {
      const day = toDay(ms);
      while (i < sorted.length && (sorted[i] as string) <= day) {
        const date = sorted[i] as string;
        last = { date, rate: days.get(date) as string };
        i++;
      }
      if (day < from || !last) continue;
      if (toMs(day) - toMs(last.date) > MAX_CARRY_DAYS * DAY_MS) continue;
      const source = last.date === day ? ECB_SOURCE : ECB_CARRIED_SOURCE;
      rows.push({ date: day, base: ECB_BASE, quote, rate: last.rate, source });
    }
  }
  return rows;
}
