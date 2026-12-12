// Exact decimal arithmetic for mappings, on strings and bigints, never through a float.

/** `decimal` times a whole number, exactly: `multiplyDecimal("18.25", 3)` is `"54.75"`. */
export function multiplyDecimal(decimal: string, factor: number | bigint): string {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(decimal);
  if (!match) throw new Error(`Not an exact decimal: "${decimal}"`);
  if (typeof factor === "number" && !Number.isSafeInteger(factor)) {
    throw new Error(`Not a whole number: ${factor}`);
  }
  const [, sign, whole = "0", fraction = ""] = match;
  const product = BigInt(`${sign}${whole}${fraction}`) * BigInt(factor);
  const negative = product < 0n;
  const digits = (negative ? -product : product).toString().padStart(fraction.length + 1, "0");
  const intPart = digits.slice(0, digits.length - fraction.length);
  const fracPart = digits.slice(digits.length - fraction.length).replace(/0+$/, "");
  const value = fracPart ? `${intPart}.${fracPart}` : intPart;
  return negative && value !== "0" ? `-${value}` : value;
}

/** A non-negative exact decimal as a whole number of 10^-scale units. */
function units(decimal: string): { n: bigint; scale: number } {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(decimal);
  if (!match) throw new Error(`Not a non-negative exact decimal: "${decimal}"`);
  const [, whole = "0", fraction = ""] = match;
  return { n: BigInt(whole + fraction), scale: fraction.length };
}

/**
 * `count × numerator ÷ denominator`, rounded half up to six places (the warehouse's scale), in one
 * division so it rounds once: `scaledRatio(1100, "1", "0.55")` is `"2000"`. All three are
 * non-negative; the denominator mustn't be 0.
 */
export function scaledRatio(count: number, numerator: string, denominator: string): string {
  if (!Number.isSafeInteger(count) || count < 0) throw new Error(`Not a count: ${count}`);
  const num = units(numerator);
  const den = units(denominator);
  if (den.n === 0n) throw new Error("Division by zero");
  // count × (num.n / 10^num.scale) / (den.n / 10^den.scale), times 10^6 for six places.
  const top = BigInt(count) * num.n * 10n ** BigInt(den.scale + 6);
  const bottom = den.n * 10n ** BigInt(num.scale);
  const q = (2n * top + bottom) / (2n * bottom);
  const digits = q.toString().padStart(7, "0");
  const fraction = digits.slice(-6).replace(/0+$/, "");
  const whole = digits.slice(0, -6);
  return fraction ? `${whole}.${fraction}` : whole;
}
