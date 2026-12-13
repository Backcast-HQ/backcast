// Where an order went, at state level at the finest (ADR 0031): the country and province of its
// shipping address, or of its billing address when it has none (digital goods, many point-of-sale
// orders). Only those three fields are ever asked for: never the street, city, postal code, name
// or phone, so nothing read here can find or contact anyone.

import { z } from "zod";

const ADDRESS = "countryCodeV2 provinceCode province";
/** The order fields a place is read from, for an `orders` or `order` selection. */
export const PLACE_FIELDS = `shippingAddress { ${ADDRESS} } billingAddress { ${ADDRESS} }`;

const address = z
  .object({
    countryCodeV2: z.string().nullable().optional(),
    provinceCode: z.string().nullable().optional(),
    province: z.string().nullable().optional(),
  })
  .nullable()
  .optional();

/** The address fields on an order node; absent when the query left them out. */
export const placeNode = { shippingAddress: address, billingAddress: address };

export const placeRow = {
  /** ISO 3166-1 alpha-2. */
  countryCode: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .nullable(),
  /** Shopify's province code: "CA", "ON". */
  regionCode: z
    .string()
    .regex(/^[A-Z0-9-]{1,10}$/)
    .nullable(),
  /** Shopify's English name for the province: "California". */
  region: z.string().min(1).max(200).nullable(),
};

export interface Place {
  countryCode: string | null;
  regionCode: string | null;
  region: string | null;
}

export const NO_PLACE: Place = { countryCode: null, regionCode: null, region: null };

type Address = z.infer<typeof address>;

/**
 * An order's place: the shipping address when it names a country, else the billing address. A
 * value Shopify sends in a shape we don't expect is left out rather than failing the order: the
 * place is for maps, and the order still counts.
 */
export function placeOf(o: { shippingAddress?: Address; billingAddress?: Address }): Place {
  const from = [o.shippingAddress, o.billingAddress].find((a) =>
    /^[A-Z]{2}$/.test(a?.countryCodeV2 ?? ""),
  );
  if (!from?.countryCodeV2) return NO_PLACE;
  const code = from.provinceCode?.trim().toUpperCase() ?? "";
  const name = from.province?.trim() ?? "";
  return {
    countryCode: from.countryCodeV2,
    regionCode: /^[A-Z0-9-]{1,10}$/.test(code) ? code : null,
    region: name === "" ? null : name.slice(0, 200),
  };
}
