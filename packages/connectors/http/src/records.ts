// A JSON response turned into records: parsed with every number kept as its source text, the
// records found at a dotted path that's walked over the parsed value and never evaluated, and each
// record flattened to dotted field paths. Nothing here runs anything a response says.
import { PermanentError } from "@backcast/connectors-sdk";

/** A JSON number, kept as written: `0.1` stays `0.1` and large values keep every digit. */
export class JsonNumber {
  constructor(readonly source: string) {}
}

/** A flattened record's value: text, a number as written, a boolean, or null. */
export type Cell = string | JsonNumber | boolean | null;

/** Deeper than this, a body isn't an API answer: refused before parsing, so no walk can overflow. */
const MAX_JSON_DEPTH = 256;
/** A flattened record's limits (ADR 0027). */
export const MAX_FIELDS = 500;
export const MAX_NESTING = 10;

/** How deep a JSON text nests, read in one pass, outside strings. */
function depthOf(text: string): number {
  let depth = 0;
  let max = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (inString) {
      if (c === 92)
        i++; // a backslash escapes the next character
      else if (c === 34) inString = false;
    } else if (c === 34) inString = true;
    else if (c === 91 || c === 123) {
      depth++;
      if (depth > max) max = depth;
      if (max > MAX_JSON_DEPTH) return max;
    } else if (c === 93 || c === 125) depth--;
  }
  return max;
}

interface ReviverContext {
  source?: string;
}

/** Parses JSON text, keeping numbers as their source. Throws PermanentError for anything else. */
export function parseJson(text: string): unknown {
  const start = text.startsWith("﻿") ? 1 : 0;
  const body = start ? text.slice(start) : text;
  if (depthOf(body) > MAX_JSON_DEPTH) {
    throw new PermanentError("the response nests deeper than any API answer");
  }
  try {
    return JSON.parse(body, function (
      this: unknown,
      _key: string,
      value: unknown,
      ...rest: unknown[]
    ) {
      const context = rest[0] as ReviverContext | undefined;
      if (typeof value === "number") return new JsonNumber(context?.source ?? String(value));
      return value;
    } as (this: unknown, key: string, value: unknown) => unknown);
  } catch (error) {
    if (error instanceof SyntaxError) throw new PermanentError("the response isn't JSON");
    throw error;
  }
}

export type Segment = string | number;

/**
 * A records path such as `data.rows` or `results[0].items` as its segments; `[]` for the whole
 * body; null when it isn't one. Read character by character: no wildcards, filters or expressions.
 */
export function parsePath(path: string): Segment[] | null {
  const text = path.trim();
  if (text === "") return [];
  const out: Segment[] = [];
  let i = 0;
  let name = "";
  let afterIndex = false;
  const endName = () => {
    if (name !== "") out.push(name);
    name = "";
  };
  while (i < text.length) {
    const ch = text.charAt(i);
    if (ch === ".") {
      if (name === "" && !afterIndex) return null; // "a..b" or a leading dot
      endName();
      afterIndex = false;
      i++;
      if (i >= text.length) return null; // a trailing dot
      continue;
    }
    if (ch === "[") {
      endName();
      const close = text.indexOf("]", i + 1);
      if (close < 0) return null;
      const digits = text.slice(i + 1, close);
      if (digits.length === 0 || digits.length > 6) return null;
      for (let j = 0; j < digits.length; j++) {
        const c = digits.charCodeAt(j);
        if (c < 48 || c > 57) return null;
      }
      out.push(Number(digits));
      afterIndex = true;
      i = close + 1;
      continue;
    }
    if (ch === "]" || afterIndex) return null; // "a[0]b"
    name += ch;
    i++;
  }
  endName();
  return out.length > 50 ? null : out;
}

/** Walks a parsed value along a path, own properties only. Undefined when it leads nowhere. */
export function walk(value: unknown, segments: readonly Segment[]): unknown {
  let at: unknown = value;
  for (const s of segments) {
    if (typeof s === "number") {
      if (!Array.isArray(at) || s >= at.length) return undefined;
      at = at[s];
    } else {
      if (!at || typeof at !== "object" || Array.isArray(at) || at instanceof JsonNumber) {
        return undefined;
      }
      if (!Object.hasOwn(at, s)) return undefined;
      at = (at as Record<string, unknown>)[s];
    }
  }
  return at;
}

/** The array of records at a path. An error body with status 200 can't read as "no records". */
export function recordsAt(body: unknown, path: string): unknown[] {
  const segments = parsePath(path);
  if (segments === null) throw new PermanentError("the records path isn't a path");
  const found = walk(body, segments);
  if (!Array.isArray(found)) {
    throw new PermanentError(
      path.trim()
        ? "the records path doesn't lead to a list of records in the response"
        : "the response isn't a list of records: set the records path",
    );
  }
  return found;
}

/** A value as text, for a cursor or a next URL. Null when it's missing or empty. */
export function textAt(body: unknown, path: string): string | null {
  const segments = parsePath(path);
  if (segments === null) return null;
  const v = walk(body, segments);
  if (typeof v === "string") return v.trim() === "" ? null : v;
  if (v instanceof JsonNumber) return v.source;
  return null;
}

/**
 * A record as dotted field paths to values, in the order they're written. Arrays inside a record
 * aren't mapped. A record that isn't an object, nests deeper than 10 levels or has more than 500
 * fields is an error.
 */
export function flatten(record: unknown): Map<string, Cell> {
  if (
    !record ||
    typeof record !== "object" ||
    Array.isArray(record) ||
    record instanceof JsonNumber
  ) {
    throw new PermanentError("the records aren't objects with fields");
  }
  const out = new Map<string, Cell>();
  const visit = (value: Record<string, unknown>, prefix: string, depth: number) => {
    if (depth > MAX_NESTING) {
      throw new PermanentError(`a record nests deeper than ${MAX_NESTING} levels`);
    }
    for (const key of Object.keys(value)) {
      const v = value[key];
      const path = prefix ? `${prefix}.${key}` : key;
      if (Array.isArray(v)) continue;
      if (
        v instanceof JsonNumber ||
        typeof v === "string" ||
        typeof v === "boolean" ||
        v === null
      ) {
        out.set(path, v);
        if (out.size > MAX_FIELDS) {
          throw new PermanentError(`a record has more than ${MAX_FIELDS} fields`);
        }
      } else if (v && typeof v === "object") {
        visit(v as Record<string, unknown>, path, depth + 1);
      }
    }
  };
  visit(record as Record<string, unknown>, "", 1);
  return out;
}

/** A cell as text: a number as written, a boolean as true or false. Null stays null. */
export function cellText(cell: Cell | undefined): string | null {
  if (cell === undefined || cell === null) return null;
  if (cell instanceof JsonNumber) return cell.source;
  return typeof cell === "boolean" ? String(cell) : cell;
}
