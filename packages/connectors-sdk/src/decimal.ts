import { z } from "zod";

/**
 * An exact decimal amount as a string: `"1234.5"`, `"-0.25"`, `"0"`. Every money amount and every
 * non-integer measure in a row uses this, never a JS number, so nothing rounds through a float.
 */
export const decimalString = z
  .string()
  .regex(/^-?\d+(\.\d+)?$/, 'an exact decimal string, such as "12.34"');

/**
 * Converts a micros amount (Google Ads: millionths of the currency unit) to an exact decimal
 * string by moving the point, never by dividing a float. `"1234500000"` becomes `"1234.5"`.
 */
export function microsToDecimal(micros: string | bigint): string {
  const text = typeof micros === "bigint" ? micros.toString() : micros.trim();
  if (!/^-?\d+$/.test(text)) throw new Error(`Not a whole number of micros: "${text}"`);
  const negative = text.startsWith("-");
  const digits = (negative ? text.slice(1) : text).replace(/^0+/, "").padStart(7, "0");
  const whole = digits.slice(0, -6);
  const fraction = digits.slice(-6).replace(/0+$/, "");
  const value = fraction ? `${whole}.${fraction}` : whole;
  return negative && value !== "0" ? `-${value}` : value;
}

const DECIMAL = /^(-?)(\d+)(?:\.(\d+))?$/;

/** A decimal string as a whole number of 10^-scale units, with that scale. */
function scaled(value: string): { units: bigint; scale: number } {
  const match = DECIMAL.exec(value);
  if (!match) throw new Error(`Not an exact decimal string: "${value}"`);
  const fraction = match[3] ?? "";
  const units = BigInt(`${match[2]}${fraction}`);
  return { units: match[1] === "-" ? -units : units, scale: fraction.length };
}

function atScale(value: { units: bigint; scale: number }, scale: number): bigint {
  return value.units * 10n ** BigInt(scale - value.scale);
}

function toDecimal(units: bigint, scale: number): string {
  const negative = units < 0n;
  const digits = (negative ? -units : units).toString().padStart(scale + 1, "0");
  const whole = scale === 0 ? digits : digits.slice(0, -scale);
  const fraction = scale === 0 ? "" : digits.slice(-scale).replace(/0+$/, "");
  const text = fraction ? `${whole}.${fraction}` : whole;
  return negative && text !== "0" ? `-${text}` : text;
}

/** Adds two exact decimal strings without a float: `"0.1"` and `"0.2"` make `"0.3"`. */
export function addDecimals(a: string, b: string): string {
  const x = scaled(a);
  const y = scaled(b);
  const scale = Math.max(x.scale, y.scale);
  return toDecimal(atScale(x, scale) + atScale(y, scale), scale);
}

/** Compares two exact decimal strings: negative when `a` is less, 0 when equal, positive. */
export function compareDecimals(a: string, b: string): number {
  const x = scaled(a);
  const y = scaled(b);
  const scale = Math.max(x.scale, y.scale);
  const diff = atScale(x, scale) - atScale(y, scale);
  return diff < 0n ? -1 : diff > 0n ? 1 : 0;
}

/** Whether an exact decimal string is zero (`"0"`, `"0.00"`, `"-0"`). */
export function isZeroDecimal(value: string): boolean {
  return scaled(value).units === 0n;
}
