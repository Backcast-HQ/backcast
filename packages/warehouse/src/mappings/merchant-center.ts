// Google Merchant Center streams into wh (ADR 0022). Field names follow the Merchant API's
// product_performance_view in camelCase. Days are the account's, the connection's zone. Every
// marketing method lands; the catalog binds ORGANIC only. Conversions are null where Google gives
// none (anything but free listings), never 0.
import { decimalString } from "@backcast/connectors-sdk";
import { merchantPerformanceDaily, merchantProductDaily, merchantProducts } from "@backcast/db";
import { z } from "zod";
import { defineWhMapping, type MapContext } from "../wh.ts";

const count = z.int().nonnegative();
const nonNegative = decimalString.refine((v) => !v.startsWith("-"), "is negative");

const measures = {
  date: z.iso.date(),
  /** MarketingMethodEnum: ORGANIC (free listings), ADS (Shopping ads), AFFILIATE. Open. */
  marketingMethod: z.string().regex(/^[A-Z][A-Z_]{0,40}$/),
  /** ISO 3166-1 alpha-2, or ZZ where Google can't tell. */
  customerCountry: z.string().regex(/^[A-Z]{2}$/),
  clicks: count,
  impressions: count,
  conversions: nonNegative.nullable(),
  conversionValue: nonNegative.nullable(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .nullable(),
  /** The currency as a key, '' where there's none: two currencies are two rows. */
  currencyKey: z.union([z.literal(""), z.string().regex(/^[A-Z]{3}$/)]),
};
const valueHasCurrency = {
  check: (r: { conversionValue: string | null; currency: string | null; currencyKey: string }) =>
    r.currencyKey === (r.currency ?? "") &&
    (r.conversionValue === null || Number(r.conversionValue) === 0 || r.currency !== null),
  message: {
    message: "a conversion value needs its currency, named in its key",
    path: ["currency"],
  },
};

/** performance_daily: the account's totals per day, keyed [marketingMethod, customerCountry, currencyKey]. */
export const merchantPerformanceRow = z
  .object(measures)
  .refine(valueHasCurrency.check, valueHasCurrency.message);

const attribute = z.string().max(1000).nullable();

/** product_daily: the re-cut by offer, keyed [marketingMethod, customerCountry, offerId, currencyKey]. */
export const merchantProductRow = z
  .object({
    ...measures,
    offerId: z.string().min(1).max(200),
    title: attribute,
    brand: attribute,
    categoryL1: attribute,
    categoryL2: attribute,
    categoryL3: attribute,
    categoryL4: attribute,
    categoryL5: attribute,
    productTypeL1: attribute,
    productTypeL2: attribute,
    productTypeL3: attribute,
    productTypeL4: attribute,
    productTypeL5: attribute,
    customLabel0: attribute,
    customLabel1: attribute,
    customLabel2: attribute,
    customLabel3: attribute,
    customLabel4: attribute,
  })
  .refine(valueHasCurrency.check, valueHasCurrency.message);

type Measures = z.infer<typeof merchantPerformanceRow>;

function measuresOf(row: Measures, ctx: MapContext) {
  return {
    workspaceId: ctx.workspaceId,
    connectionId: ctx.connectionId,
    date: row.date,
    marketingMethod: row.marketingMethod,
    customerCountry: row.customerCountry,
    sourceTz: ctx.sourceTz,
    clicks: row.clicks,
    impressions: row.impressions,
    conversions: row.conversions,
    conversionValue: row.conversionValue,
    currency: row.currency,
    currencyKey: row.currencyKey,
    runId: ctx.runId,
  };
}

export const merchantPerformance = defineWhMapping({
  provider: "merchant-center",
  stream: "performance_daily",
  table: merchantPerformanceDaily,
  payload: merchantPerformanceRow,
  map: (row, ctx) => [measuresOf(row, ctx)],
});

export const merchantProductsDaily = defineWhMapping({
  provider: "merchant-center",
  stream: "product_daily",
  table: merchantProductDaily,
  payload: merchantProductRow,
  map: (row, ctx) => [{ ...measuresOf(row, ctx), offerId: row.offerId }],
  dimension: {
    table: merchantProducts,
    key: [merchantProducts.workspaceId, merchantProducts.connectionId, merchantProducts.offerId],
    map: (row, ctx) => [
      {
        workspaceId: ctx.workspaceId,
        connectionId: ctx.connectionId,
        offerId: row.offerId,
        title: row.title,
        brand: row.brand,
        categoryL1: row.categoryL1,
        categoryL2: row.categoryL2,
        categoryL3: row.categoryL3,
        categoryL4: row.categoryL4,
        categoryL5: row.categoryL5,
        productTypeL1: row.productTypeL1,
        productTypeL2: row.productTypeL2,
        productTypeL3: row.productTypeL3,
        productTypeL4: row.productTypeL4,
        productTypeL5: row.productTypeL5,
        customLabel0: row.customLabel0,
        customLabel1: row.customLabel1,
        customLabel2: row.customLabel2,
        customLabel3: row.customLabel3,
        customLabel4: row.customLabel4,
      },
    ],
  },
});
