// MerchantQL over product_performance_view, and turning its pages into exact rows. Requests name
// fields in snake_case; responses come back in camelCase.
import { decimalString, microsToDecimal, PermanentError } from "@backcast/connectors-sdk";
import { z } from "zod";

/** The catalog attributes the product cut carries: response field to MerchantQL field. */
export const PRODUCT_ATTRIBUTES = {
  title: "title",
  brand: "brand",
  categoryL1: "category_l1",
  categoryL2: "category_l2",
  categoryL3: "category_l3",
  categoryL4: "category_l4",
  categoryL5: "category_l5",
  productTypeL1: "product_type_l1",
  productTypeL2: "product_type_l2",
  productTypeL3: "product_type_l3",
  productTypeL4: "product_type_l4",
  productTypeL5: "product_type_l5",
  customLabel0: "custom_label0",
  customLabel1: "custom_label1",
  customLabel2: "custom_label2",
  customLabel3: "custom_label3",
  customLabel4: "custom_label4",
} as const;
export type ProductAttribute = keyof typeof PRODUCT_ATTRIBUTES;

/**
 * Only the additive measures. The view also offers click_through_rate and conversion_rate, which
 * are ratios and wrong as soon as two days or two countries add up, so they're never read.
 */
const MEASURES = ["clicks", "impressions", "conversions", "conversion_value"];

/** The MerchantQL for one window, the account's totals or the product cut. */
export function merchantQuery(cut: "totals" | "products", from: string, to: string): string {
  const fields = [
    "date",
    "marketing_method",
    "customer_country_code",
    ...(cut === "products" ? ["offer_id", ...Object.values(PRODUCT_ATTRIBUTES)] : []),
    ...MEASURES,
  ];
  return `SELECT ${fields.join(", ")} FROM product_performance_view WHERE date BETWEEN '${from}' AND '${to}'`;
}

/** int64 metrics come as JSON strings; proto3 leaves a zero out entirely. */
const int64 = z
  .union([z.string().regex(/^\d+$/), z.int().nonnegative()])
  .optional()
  .transform((v, ctx) => {
    const n = Number(v ?? 0);
    if (!Number.isSafeInteger(n)) {
      ctx.addIssue({ code: "custom", message: "is past 2^53" });
      return z.NEVER;
    }
    return n;
  });

const text = z.string().optional();

const view = z
  .object({
    date: z.object({ year: z.int(), month: z.int(), day: z.int() }),
    marketingMethod: z.string().regex(/^[A-Z][A-Z_]{0,40}$/),
    customerCountryCode: z
      .string()
      .regex(/^[A-Z]{2}$/)
      .optional(),
    offerId: z.string().min(1).max(200).optional(),
    clicks: int64,
    impressions: int64,
    /** A double: Google credits part of a conversion across clicks. */
    conversions: z.number().nonnegative().optional(),
    conversionValue: z
      .object({
        amountMicros: z.union([z.string().regex(/^\d+$/), z.int().nonnegative()]).optional(),
        currencyCode: z
          .string()
          .regex(/^[A-Z]{3}$/)
          .optional(),
      })
      .optional(),
    ...Object.fromEntries(Object.keys(PRODUCT_ATTRIBUTES).map((k) => [k, text])),
  })
  .loose();

export const reportPage = z.object({
  results: z.array(z.object({ productPerformanceView: view }).loose()).optional(),
  nextPageToken: z.string().optional(),
});
export type ReportPage = z.infer<typeof reportPage>;

const count = z.int().nonnegative();
const nonNegative = decimalString.refine((v) => !v.startsWith("-"), "is negative");

export const totalsRow = z.object({
  date: z.iso.date(),
  /** ORGANIC (free listings), ADS (Shopping ads), AFFILIATE: as Google sends it. */
  marketingMethod: z.string().regex(/^[A-Z][A-Z_]{0,40}$/),
  /** ISO 3166-1 alpha-2, or ZZ where Google can't tell. */
  customerCountry: z.string().regex(/^[A-Z]{2}$/),
  clicks: count,
  impressions: count,
  /** Free listings only; null where Google gives none (Shopping ads, affiliate). */
  conversions: nonNegative.nullable(),
  conversionValue: nonNegative.nullable(),
  /** The conversion value's currency; null with no value. */
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .nullable(),
  /**
   * The currency as a key column, '' where there's none: Google may split a combination by
   * currency, and a key can't hold a null. Two currencies are two rows, never one sum.
   */
  currencyKey: z.union([z.literal(""), z.string().regex(/^[A-Z]{3}$/)]),
});
export type TotalsRow = z.infer<typeof totalsRow>;

const attribute = z.string().max(1000).nullable();
export const productRow = totalsRow.extend({
  offerId: z.string().min(1).max(200),
  ...(Object.fromEntries(Object.keys(PRODUCT_ATTRIBUTES).map((k) => [k, attribute])) as Record<
    ProductAttribute,
    typeof attribute
  >),
});
export type ProductRow = z.infer<typeof productRow>;

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * A JSON number as an exact decimal string, read from its shortest text form (the value Google
 * meant), moving the point for exponent forms rather than doing float arithmetic.
 */
export function numberToDecimal(value: number): string {
  if (!Number.isFinite(value)) throw new PermanentError(`Merchant Center sent ${value}`);
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(String(value));
  if (!match) throw new PermanentError(`Merchant Center sent ${value}`);
  const [, sign = "", whole = "", fraction = "", exp = "0"] = match;
  const digits = whole + fraction;
  const point = whole.length + Number(exp);
  const padded = point <= 0 ? "0".repeat(1 - point) + digits : digits.padEnd(point, "0");
  const at = Math.max(point, 1);
  const int = padded.slice(0, at).replace(/^0+(?=\d)/, "");
  const frac = padded.slice(at).replace(/(?<!0)0+$/, "");
  const out = frac ? `${int}.${frac}` : int;
  return sign && /[1-9]/.test(out) ? `-${out}` : out;
}

/** Adds two non-negative exact decimals. */
export function addDecimal(a: string, b: string): string {
  const [ai = "0", af = ""] = a.split(".");
  const [bi = "0", bf = ""] = b.split(".");
  const scale = Math.max(af.length, bf.length);
  const sum = BigInt(ai + af.padEnd(scale, "0")) + BigInt(bi + bf.padEnd(scale, "0"));
  const digits = sum.toString().padStart(scale + 1, "0");
  const int = digits.slice(0, digits.length - scale);
  const frac = digits.slice(digits.length - scale).replace(/(?<!0)0+$/, "");
  return frac ? `${int}.${frac}` : int;
}

type View = z.infer<typeof view>;

function measures(v: View, date: string): Omit<TotalsRow, "date" | "customerCountry"> {
  const value = v.conversionValue;
  const hasValue = value?.amountMicros !== undefined;
  if (hasValue && value?.currencyCode === undefined) {
    throw new PermanentError(`Merchant Center sent a conversion value with no currency on ${date}`);
  }
  // Conversions and their value exist for free listings only. Google leaves a zero out of the
  // response (a Price with no amountMicros, or no Price), so an ORGANIC row without them had
  // none; any other row's are not reported at all.
  const organic = v.marketingMethod === "ORGANIC";
  const currency = hasValue || organic ? (value?.currencyCode ?? null) : null;
  return {
    marketingMethod: v.marketingMethod,
    clicks: v.clicks,
    impressions: v.impressions,
    conversions:
      v.conversions !== undefined ? numberToDecimal(v.conversions) : organic ? "0" : null,
    conversionValue: hasValue ? microsToDecimal(String(value?.amountMicros)) : organic ? "0" : null,
    currency,
    currencyKey: currency ?? "",
  };
}

/** Adds a second row with the same key, currency included, into the first. */
function merge<R extends TotalsRow>(into: R, row: R): void {
  into.clicks += row.clicks;
  into.impressions += row.impressions;
  if (row.conversions !== null) {
    into.conversions = addDecimal(into.conversions ?? "0", row.conversions);
  }
  if (row.conversionValue !== null) {
    into.conversionValue = addDecimal(into.conversionValue ?? "0", row.conversionValue);
  }
}

/**
 * Turns pages into one row per key. Google sends one row per segment combination, but its Price
 * fields may split a combination by currency, so the currency is part of each row's key: two
 * currencies make two rows, never one sum, and rows sharing a whole key are added up rather than
 * trusted to be unique.
 */
export function totalsRows(pages: readonly ReportPage[]): TotalsRow[] {
  const out = new Map<string, TotalsRow>();
  for (const page of pages) {
    for (const { productPerformanceView: v } of page.results ?? []) {
      const date = `${v.date.year}-${pad(v.date.month)}-${pad(v.date.day)}`;
      const row: TotalsRow = {
        date,
        customerCountry: v.customerCountryCode ?? "ZZ",
        ...measures(v, date),
      };
      const key = `${date} ${row.marketingMethod} ${row.customerCountry} ${row.currencyKey}`;
      const known = out.get(key);
      if (known) merge(known, row);
      else out.set(key, row);
    }
  }
  return [...out.values()];
}

/** As totalsRows, for the product cut: one row per offer too, with its catalog attributes. */
export function productRows(pages: readonly ReportPage[]): ProductRow[] {
  const out = new Map<string, ProductRow>();
  for (const page of pages) {
    for (const { productPerformanceView: v } of page.results ?? []) {
      const date = `${v.date.year}-${pad(v.date.month)}-${pad(v.date.day)}`;
      if (v.offerId === undefined) {
        throw new PermanentError(`Merchant Center sent a product row with no offer id on ${date}`);
      }
      const attributes = Object.fromEntries(
        Object.keys(PRODUCT_ATTRIBUTES).map((k) => {
          const value = (v as Record<string, unknown>)[k];
          return [k, typeof value === "string" && value !== "" ? value : null];
        }),
      ) as Record<ProductAttribute, string | null>;
      const row: ProductRow = {
        date,
        customerCountry: v.customerCountryCode ?? "ZZ",
        offerId: v.offerId,
        ...attributes,
        ...measures(v, date),
      };
      const key = `${date} ${row.marketingMethod} ${row.customerCountry} ${row.offerId} ${row.currencyKey}`;
      const known = out.get(key);
      if (known) merge(known, row);
      else out.set(key, row);
    }
  }
  return [...out.values()];
}
