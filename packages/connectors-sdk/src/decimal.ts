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
