// Dates going into a request ({{start}} and {{end}}) and coming out of a record's date field. An
// instant is a day's start in the connection's zone going in, and is bucketed into that zone
// coming out, so a day is the API's day as the team said it reports them.
import { addDays, dayIn, type DateString } from "@backcast/connectors-sdk";
import { parseDate } from "@backcast/connector-csv";

export const DATE_FORMATS = [
  "YYYY-MM-DD",
  "YYYYMMDD",
  "MM/DD/YYYY",
  "DD/MM/YYYY",
  "iso",
  "unix",
  "unix_ms",
] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];

/** Whether a format writes a number (so a JSON string that is only that placeholder is one). */
export const isNumericFormat = (f: DateFormat) => f === "unix" || f === "unix_ms";

/** The UTC offset of `zone` at `utcMs`, in milliseconds. */
function offsetMs(zone: string, utcMs: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(new Date(utcMs));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const asUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second"),
  );
  return asUtc - (utcMs - (utcMs % 1000));
}

/** Epoch milliseconds of the start of `date` in `zone`. */
export function dayStartMs(date: DateString, zone: string): number {
  const midnightUtc = Date.parse(`${date}T00:00:00Z`);
  // Two passes settle a day whose midnight falls near an offset change.
  let guess = midnightUtc - offsetMs(zone, midnightUtc);
  guess = midnightUtc - offsetMs(zone, guess);
  return guess;
}

/** A day written in the configured format, for a request. */
export function formatDate(date: DateString, format: DateFormat, zone: string): string {
  const [y = "", m = "", d = ""] = date.split("-");
  switch (format) {
    case "YYYY-MM-DD":
      return date;
    case "YYYYMMDD":
      return `${y}${m}${d}`;
    case "MM/DD/YYYY":
      return `${m}/${d}/${y}`;
    case "DD/MM/YYYY":
      return `${d}/${m}/${y}`;
    case "iso":
      return new Date(dayStartMs(date, zone)).toISOString();
    case "unix":
      return String(Math.floor(dayStartMs(date, zone) / 1000));
    case "unix_ms":
      return String(dayStartMs(date, zone));
  }
}

/** The `{{end}}` of a range: its last day, or the day after it when the API wants it exclusive. */
export function endOf(to: DateString, exclusive: boolean): DateString {
  return exclusive ? addDays(to, 1) : to;
}

function allDigits(text: string): boolean {
  if (text.length === 0) return false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 48 || c > 57) return false;
  }
  return true;
}

/** Whether text is an ISO date and time with a zone (Z or an offset): an instant. */
function isInstant(text: string): boolean {
  if (text.length < 20 || text.length > 35) return false;
  if (text[4] !== "-" || text[7] !== "-" || (text[10] !== "T" && text[10] !== " ")) return false;
  const last = text[text.length - 1];
  if (last === "Z" || last === "z") return true;
  // An offset: +HH:MM, +HHMM or +HH at the end, after the time.
  const tail = text.slice(19);
  return tail.includes("+") || tail.includes("-");
}

/**
 * A record's date as a day in `zone`, or null. Reads what the table reader reads, plus ISO
 * instants and Unix seconds or milliseconds (as JSON numbers or digit strings), each bucketed into
 * the zone. A plain eight-digit number is YYYYMMDD.
 */
export function readDate(
  cell: string | null,
  numeric: boolean,
  zone: string,
  order: "mdy" | "dmy",
): string | null {
  if (cell === null) return null;
  const text = cell.trim();
  if (allDigits(text) && (numeric || text.length >= 9)) {
    if (text.length >= 9 && text.length <= 11)
      return dayIn(new Date(Number(text) * 1000).toISOString(), zone);
    if (text.length >= 12 && text.length <= 14)
      return dayIn(new Date(Number(text)).toISOString(), zone);
  }
  if (isInstant(text)) {
    const ms = Date.parse(text.replace(" ", "T"));
    return Number.isNaN(ms) ? null : dayIn(new Date(ms).toISOString(), zone);
  }
  // A JSON number that isn't a Unix time (a spreadsheet serial, YYYYMMDD) reads as the table does.
  return (
    parseDate(numeric ? Number(text) : text, order) ?? (numeric ? parseDate(text, order) : null)
  );
}
