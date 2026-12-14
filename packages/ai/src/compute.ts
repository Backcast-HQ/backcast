// The assistant's arithmetic (ADR 0024). Every number in an answer that isn't read straight from a
// tool result comes from here, so the checker can trace it: a compute result counts as traced
// when every input it was given traces to a result. Exact decimals, never floats.
import Decimal from "decimal.js";
import { z } from "zod";

const Num = z
  .string()
  .regex(/^-?\d+(\.\d+)?$/, "a decimal number as a string, such as 1234.5")
  .meta({ description: "A number as written in a tool result: digits, an optional point." });

export const COMPUTE_OPS = [
  "sum",
  "difference",
  "change",
  "percent_change",
  "ratio",
  "share",
] as const;
export type ComputeOp = (typeof COMPUTE_OPS)[number];

export const ComputeInput = z
  .object({
    op: z.enum(COMPUTE_OPS).meta({
      description:
        "sum: all values added. difference: first minus second. change: second minus first (from, to). percent_change: change as a percent of the first. ratio: first divided by second. share: first as a percent of second.",
    }),
    values: z.array(Num).min(1).max(100),
  })
  .strict();
export type ComputeInput = z.infer<typeof ComputeInput>;

export type ComputeOutcome = { ok: true; result: string } | { ok: false; error: string };

/** Places kept in a result: more than any answer writes, so rounding happens in the text. */
const PLACES = 10;

/** Runs one computation. Never throws: a bad input is an error the model reads. */
export function compute(input: ComputeInput): ComputeOutcome {
  const v = input.values.map((s) => new Decimal(s));
  if (input.op === "sum") {
    return { ok: true, result: plain(v.reduce((a, b) => a.plus(b), new Decimal(0))) };
  }
  const [a, b] = v;
  if (v.length !== 2 || !a || !b) return { ok: false, error: `${input.op} takes two values.` };
  switch (input.op) {
    case "difference":
      return { ok: true, result: plain(a.minus(b)) };
    case "change":
      return { ok: true, result: plain(b.minus(a)) };
    case "percent_change":
      if (a.isZero()) return { ok: false, error: "No percent change from zero." };
      return { ok: true, result: plain(b.minus(a).div(a).times(100)) };
    case "ratio":
    case "share":
      if (b.isZero()) return { ok: false, error: "Can't divide by zero." };
      return { ok: true, result: plain(a.div(b).times(input.op === "share" ? 100 : 1)) };
  }
}

/** A decimal as plain digits, at most PLACES of them after the point, no exponent or trailing 0. */
function plain(d: Decimal): string {
  const s = d.toDecimalPlaces(PLACES).toFixed();
  return s.includes(".") ? s.replace(/\.?0+$/, "") : s === "-0" ? "0" : s;
}
