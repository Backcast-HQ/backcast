// The number check (ADR 0024): after an answer finishes, every number it states must trace to a
// value in the turn's tool results, re-run, or to a `compute` result whose inputs are result values.
// Numbers that don't are flagged; the chat shows them, and features that publish text block on them.
//
// With metrics by source (ADR 0042), a number that traces is flagged too when it was made by adding
// sources together, which Backcast never does on its own, or when it's a team's blend and the
// answer doesn't call it one, by its label, with the sources of its parts.
import Decimal from "decimal.js";
import type { ComputeInput } from "./compute.ts";
import {
  crosses,
  namesBlend,
  readsOf,
  readsSource,
  sourceFacts,
  type ReadValue,
  type SourceFacts,
} from "./sources.ts";

/** A number as the answer states it. */
export interface StatedNumber {
  /** The characters it was written with, such as `$1.2M` or `12.5%`. */
  text: string;
  start: number;
  end: number;
  /** The digits as written, without grouping: `1.2` for `$1.2M`. */
  digits: string;
  /** How many places after the point were written. */
  places: number;
  /** 1, or 1e3, 1e6, 1e9 for a thousands, millions or billions suffix or word. */
  scale: number;
  /** Written as a percent, or in percentage points. */
  percent: boolean;
  /** Written with a minus sign. */
  negative: boolean;
  /** Written with a currency symbol or code. */
  money: boolean;
  /** Written with thousands separators. */
  grouped: boolean;
}

export interface CheckInput {
  /** The answer. */
  text: string;
  /** What the person wrote in this conversation: numbers they typed aren't checked. */
  typed: readonly string[];
  /** Every result of the turn's data tools, as re-run. */
  results: readonly unknown[];
  /** The turn's `compute` calls that answered, in order. */
  computes: readonly { input: ComputeInput; result: string }[];
  /** Plural words that name a metric (`orders`, `clicks`): a count before one is checked. */
  metricWords?: ReadonlySet<string>;
}

/**
 * Why a number is flagged, besides not tracing (no reason): it adds sources together, or it's a
 * team's blend the answer doesn't call one, with its parts' sources (ADR 0042).
 */
export type FlagReason = "adds_sources" | "blend_unnamed";

export interface Flag {
  text: string;
  start: number;
  end: number;
  /** Absent for a number that doesn't trace. */
  reason?: FlagReason;
}

export interface CheckResult {
  /** How many numbers were checked. */
  checked: number;
  /** The ones that don't trace, or break the rule on sources, in the order they appear. */
  flagged: Flag[];
}

const MONTH =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const ORD = "(?:st|nd|rd|th)?";
/** A day of the month. */
const DAY = "(?:3[01]|[12]\\d|0?[1-9])";
/** Not followed by a plural word or a percent: "week 3" is a period, "month 45 orders" isn't. */
const NOT_A_COUNT = "(?!\\s*%|\\s+[a-z]+s\\b)";
const RANGE = "\\s*(?:-|–|to|and|through|until)\\s*";

/** Spans that hold digits but no stated number: ids, dates, times and periods. */
const NOT_NUMBERS: RegExp[] = [
  // UUIDs.
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
  // ISO days and instants, and year-months.
  /\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?\b/g,
  /\b\d{4}-\d{2}\b/g,
  // Days written with slashes.
  /\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g,
  // Ranges of days by name: "1 to 19 March", "1-19 Mar", "March 1 to 19", "Mar 1–19".
  new RegExp(`\\b${DAY}${ORD}${RANGE}${DAY}${ORD}\\s+(?:of\\s+)?${MONTH}\\b`, "gi"),
  new RegExp(`\\b${MONTH}\\.?\\s+${DAY}${ORD}${RANGE}${DAY}${ORD}\\b`, "gi"),
  // Days and months by name: "Mar 5", "5 March 2026", "March 2026", "Mar 5, 2026". Only a day
  // of the month: "In March 87 orders came in" keeps its count.
  new RegExp(`\\b${MONTH}\\.?\\s+${DAY}${ORD}(?:,?\\s+\\d{4})?\\b`, "gi"),
  new RegExp(`\\b${DAY}${ORD}\\s+(?:of\\s+)?${MONTH}\\.?(?:,?\\s+\\d{4})?\\b`, "gi"),
  new RegExp(`\\b${MONTH}\\.?\\s+\\d{4}\\b`, "gi"),
  // Times of day.
  /\b\d{1,2}:\d{2}(?::\d{2})?(?:\s?[ap]\.?m\.?)?/gi,
  /\b\d{1,2}\s?[ap]\.?m\.?(?![a-z])/gi,
  // Periods: "last 30 days", "a 7-day window", "12 months", "week 3", "Q3" (a word joined to it).
  /\b\d+(?:\s|-)(?:days?|weeks?|months?|quarters?|years?|hours?|minutes?)\b/gi,
  new RegExp(
    `\\b(?:days?|weeks?|months?|quarters?|years?)\\s+\\d{1,2}(?:\\s*(?:-|–|to|and)\\s*\\d{1,2})?\\b${NOT_A_COUNT}`,
    "gi",
  ),
  // List markers at the start of a line, and rankings: "#1".
  /^[ \t]*\d{1,3}[.)](?=\s)/gm,
  /#\d+\b/g,
];

const CURRENCY_CODE = "USD|EUR|GBP|CAD|AUD|NZD|JPY|CHF|SEK|NOK|DKK|PLN|INR|BRL|MXN|ZAR|SGD|HKD|AED";

/**
 * A number: an optional currency symbol or code, a sign, digits (grouped or not, with a point), and
 * an optional unit: a percent sign or word, percentage points, a thousands, millions or billions
 * suffix or word, or an `x` (a multiple, as ROAS is written). A number joined to other letters
 * ("Q3", "1st", "v2") isn't one.
 */
const NUMBER = new RegExp(
  `(?<![\\p{L}\\p{N}_.#])(?<code>\\b(?:${CURRENCY_CODE})\\s)?(?<sign1>(?<=^|[\\s(])[-−+](?=[$€£¥₹\\d]))?(?<sym>[$€£¥₹])?\\s?(?<sign2>(?<=[$€£¥₹]\\s?)[-−+](?=\\d))?` +
    `(?<num>\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)` +
    `(?<suf>\\s?%|\\s(?:percent|per cent)\\b|\\s?(?:pp|pts?)(?![\\p{L}])|\\s?(?:k|K|M|MM|m|mm|mn|B|bn)(?![\\p{L}])|\\s(?:thousand|million|billion)\\b|[xX](?![\\p{L}]))?` +
    `(?![\\p{L}\\p{N}_]|\\.\\d)`,
  "gu",
);

const SCALE: Record<string, number> = {
  k: 1e3,
  K: 1e3,
  thousand: 1e3,
  M: 1e6,
  MM: 1e6,
  m: 1e6,
  mm: 1e6,
  mn: 1e6,
  million: 1e6,
  B: 1e9,
  bn: 1e9,
  billion: 1e9,
};
const PERCENT = new Set(["%", "percent", "per cent", "pp", "pt", "pts"]);

/** Blanks `[start, end)` in `masked`, keeping every other index where it was. */
function blank(masked: string[], start: number, end: number) {
  for (let i = start; i < end; i++) masked[i] = " ";
}

/** Every number written in `text`, leaving out ids, dates, times, periods and list markers. */
export function findNumbers(text: string, names: ReadonlySet<string> = new Set()): StatedNumber[] {
  // One entry per UTF-16 unit, so spans line up with `text`'s indexes.
  const masked = text.split("");
  for (const re of NOT_NUMBERS) {
    for (const m of text.matchAll(re)) blank(masked, m.index, m.index + m[0].length);
  }
  // A quoted name a tool returned ("Spring Sale 2026", `Campaign 12`) is a name, not numbers.
  if (names.size > 0) {
    for (const m of text.matchAll(/"([^"\n]{1,200})"|“([^”\n]{1,200})”|`([^`\n]{1,200})`/g)) {
      const inner = (m[1] ?? m[2] ?? m[3] ?? "").trim().toLowerCase();
      if (names.has(inner)) blank(masked, m.index, m.index + m[0].length);
    }
  }
  const scan = masked.join("");
  const found: StatedNumber[] = [];
  for (const m of scan.matchAll(NUMBER)) {
    const g = m.groups ?? {};
    const num = g.num as string;
    const suffix = (g.suf ?? "").trim();
    const digits = num.replace(/,/g, "");
    // `\s?` may take a space before the digits when nothing else leads: leave it off the span.
    const written = m[0].trim();
    const start = m.index + m[0].length - m[0].trimStart().length;
    found.push({
      text: written,
      start,
      end: start + written.length,
      digits,
      places: digits.includes(".") ? (digits.split(".")[1] as string).length : 0,
      scale: SCALE[suffix] ?? 1,
      percent: PERCENT.has(suffix),
      negative: g.sign1 === "-" || g.sign1 === "−" || g.sign2 === "-" || g.sign2 === "−",
      money: Boolean(g.sym || g.code),
      grouped: num.includes(","),
    });
  }
  return found;
}

/** Whether `n` is a plain whole number: no point, grouping, currency or unit. */
const bare = (n: StatedNumber) =>
  n.places === 0 && !n.grouped && !n.money && !n.percent && n.scale === 1;

/** Words before a small number that make it a list count: "top 3", "the first 2". */
const COUNT_BEFORE = /\b(?:top|bottom|best|worst|first|last|next|these|those|all)\s+$/i;
/** Words that end in s but aren't plurals. */
const NOT_PLURAL = new Set([
  "this",
  "was",
  "has",
  "its",
  "is",
  "as",
  "us",
  "versus",
  "plus",
  "thus",
  "does",
  "goes",
  "less",
  "across",
  "always",
  "perhaps",
  "whereas",
  "yes",
  "minus",
  "times",
]);

/** The word after a number, lowercased, if there is one. */
const nextWord = (text: string, n: StatedNumber) =>
  /^\s+([\p{L}-]+)/u.exec(text.slice(n.end))?.[1]?.toLowerCase();

const isPlural = (word: string | undefined) =>
  !!word && word.length >= 3 && word.endsWith("s") && !word.endsWith("ss") && !NOT_PLURAL.has(word);

/** Whether a number is a count that isn't checked: up to 10, before a plural that isn't a metric. */
function isListCount(text: string, n: StatedNumber, metricWords: ReadonlySet<string>): boolean {
  if (!bare(n) || Number(n.digits) > 10) return false;
  const next = nextWord(text, n);
  // A count of a metric ("8 orders") is a number the answer states, however it's introduced.
  if (next && metricWords.has(next)) return false;
  if (COUNT_BEFORE.test(text.slice(Math.max(0, n.start - 12), n.start))) return true;
  return isPlural(next);
}

/** Words before a number that make it a year, whatever follows: "in 2026 orders rose". */
const YEAR_BEFORE = new RegExp(`\\b(?:in|since|during|year|fy|${MONTH}\\.?)\\s+$`, "i");

/**
 * Whether a bare number is a year: 1900 to 2100, introduced as one ("in 2026") or not counting a
 * metric ("2026 sales were", but not "rose to 2050 orders").
 */
function isYear(text: string, n: StatedNumber, metricWords: ReadonlySet<string>): boolean {
  if (!bare(n) || n.digits.length !== 4 || +n.digits < 1900 || +n.digits > 2100) return false;
  if (YEAR_BEFORE.test(text.slice(Math.max(0, n.start - 12), n.start))) return true;
  const next = nextWord(text, n);
  return !(next && metricWords.has(next));
}

/** A typed number's identity: its digits, scale and whether it's a percent. */
const typedKey = (n: StatedNumber) =>
  `${new Decimal(n.digits).toString()}|${n.scale}|${n.percent ? "%" : ""}`;

/**
 * Values in tool results: every number and decimal string, and the ids and names among them. A
 * decimal string under a sourced or blend key (a row's `values` and `parts`), or in an object
 * about one (a target's `metric`, a blend part's `key` beside its `value`), reads what that key
 * reads (ADR 0042).
 */
function collect(results: readonly unknown[], facts: SourceFacts) {
  const values: ReadValue[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  const plain = (value: Decimal): ReadValue => ({
    value,
    reads: null,
    blend: null,
    crossing: false,
  });
  // A query answers many rows of the same keys: each key's reads are worked out once.
  const known = new Map<string, ReadonlySet<string> | null>();
  const readsFor = (about: string) => {
    if (!known.has(about)) known.set(about, readsOf(about, facts));
    return known.get(about) ?? null;
  };
  const walk = (v: unknown, key: string, about: string | null) => {
    if (typeof v === "number" && Number.isFinite(v)) {
      values.push(plain(new Decimal(v)));
      if (key === "id" || key.endsWith("_id")) ids.add(String(v));
    } else if (typeof v === "string") {
      if (/^-?\d+(\.\d+)?$/.test(v)) {
        values.push({
          value: new Decimal(v),
          reads: about ? readsFor(about) : null,
          blend: about?.startsWith("blend.") ? about : null,
          crossing: false,
        });
      }
      if (key === "id" || key.endsWith("_id") || key.endsWith("_ids")) ids.add(v.toLowerCase());
      else if (/\d/.test(v) && v.length <= 200) names.add(v.trim().toLowerCase());
    } else if (Array.isArray(v)) {
      for (const item of v) walk(item, key, about);
    } else if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      let own = about;
      if (typeof o.metric === "string" && readsSource(o.metric)) own = o.metric;
      else if (typeof o.key === "string" && readsSource(o.key) && "value" in o) own = o.key;
      for (const [k, item] of Object.entries(o)) walk(item, k, readsSource(k) ? k : own);
    }
  };
  for (const r of results) walk(r, "", null);
  return { values, ids, names };
}

/**
 * Whether `value` rounds or truncates to `n` at the precision written, scaled the same way. A
 * number written with a minus needs a negative value; one written without may be a fall ("down
 * 5%"), so it's compared by size.
 */
function tracesTo(value: Decimal, n: StatedNumber): boolean {
  if (n.negative && !value.isNegative()) return false;
  const stated = new Decimal(n.digits);
  const base = value.abs().div(n.scale);
  // A percent can be a percent value as returned, or a ratio written as one.
  const candidates = n.percent ? [base, base.times(100)] : [base];
  return candidates.some(
    (c) =>
      c.toDecimalPlaces(n.places, Decimal.ROUND_HALF_UP).equals(stated) ||
      c.toDecimalPlaces(n.places, Decimal.ROUND_DOWN).equals(stated),
  );
}

/** Checks an answer's numbers against the turn's results. */
export function checkNumbers(input: CheckInput): CheckResult {
  const facts = sourceFacts(input.results);
  const { values, ids, names } = collect(input.results, facts);
  const metricWords = input.metricWords ?? new Set<string>();

  // A compute result counts as a value once every input it was given is exactly a value: a result
  // value, or an earlier traced compute result. Rounding is for the answer's text, not for inputs.
  const exact = new Map<string, ReadValue[]>();
  const add = (v: ReadValue) => {
    const key = v.value.toString();
    const same = exact.get(key);
    if (same) same.push(v);
    else exact.set(key, [v]);
  };
  for (const v of values) add(v);
  const pending = [...input.computes];
  for (let added = true; added && pending.length > 0;) {
    added = false;
    for (let i = 0; i < pending.length; i++) {
      const c = pending[i];
      const ins = c?.input.values.map((v) => exact.get(new Decimal(v).toString()));
      if (c && ins?.every((found) => found !== undefined)) {
        const out = { ...computed(c.input.op, ins as ReadValue[][]), value: new Decimal(c.result) };
        values.push(out);
        add(out);
        pending.splice(i--, 1);
        added = true;
      }
    }
  }

  const typed = new Set(input.typed.flatMap((t) => findNumbers(t).map(typedKey)));
  const result: CheckResult = { checked: 0, flagged: [] };
  for (const n of findNumbers(input.text, names)) {
    if (isYear(input.text, n, metricWords)) continue;
    if (typed.has(typedKey(n))) continue;
    if (bare(n) && ids.has(n.digits)) continue;
    if (isListCount(input.text, n, metricWords)) continue;
    result.checked++;
    const flag = { text: n.text, start: n.start, end: n.end };
    const found = values.filter((v) => tracesTo(v.value, n));
    if (found.length === 0) {
      result.flagged.push(flag);
      continue;
    }
    // A number Backcast made by adding sources isn't stated, whatever it traces to.
    const allowed = found.filter((v) => !v.crossing);
    if (allowed.length === 0) {
      result.flagged.push({ ...flag, reason: "adds_sources" });
      continue;
    }
    // A blend's number is the team's: the answer calls it a blend and names its parts' sources.
    if (allowed.some((v) => v.blend === null)) continue;
    const blends = new Set(allowed.map((v) => v.blend as string));
    if (![...blends].some((b) => namesBlend(input.text, b, facts))) {
      result.flagged.push({ ...flag, reason: "blend_unnamed" });
    }
  }
  return result;
}

/**
 * What a compute result reads, from what its inputs could be (each input may equal several
 * values): the union of what they read, a blend's when every input is one blend's own value, and
 * crossing when the step adds sources together or an input already did.
 */
function computed(op: ComputeInput["op"], ins: readonly ReadValue[][]): Omit<ReadValue, "value"> {
  // An input reads something only when every value it could be does.
  const reads = ins.map((found) =>
    found.every((v) => v.reads !== null)
      ? new Set(found.flatMap((v) => [...(v.reads as ReadonlySet<string>)]))
      : null,
  );
  const known = reads.filter((r): r is Set<string> => r !== null);
  const blends = ins.map((found) =>
    found.every((v) => v.blend !== null && v.blend === found[0]?.blend) ? found[0]?.blend : null,
  );
  const blend = blends.every((b) => b && b === blends[0]) ? (blends[0] ?? null) : null;
  return {
    reads: known.length > 0 ? new Set(known.flatMap((r) => [...r])) : null,
    blend,
    crossing: ins.some((found) => found.every((v) => v.crossing)) || crosses(op, known),
  };
}
