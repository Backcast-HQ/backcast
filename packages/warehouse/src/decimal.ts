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
