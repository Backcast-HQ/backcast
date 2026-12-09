// What the "Create a workspace" and "Add a brand" forms accept, checked before anything is
// written. The database checks the same rules again (slug pattern, tz names, currency shape).
import type { MembershipRole } from "@backcast/db";
import { z } from "zod";
import { isBusinessType, type BusinessType } from "./business-types.ts";
import { currentZoneName, SLUG_PATTERN, slugify } from "./tenancy-names.ts";

export { currentZoneName, SLUG_PATTERN, slugify };

/** IANA time zone names, current spellings, UTC first. */
export const TIME_ZONES: readonly string[] = [
  "UTC",
  ...[...new Set(Intl.supportedValuesOf("timeZone").map(currentZoneName))].sort(),
];

// Codes ICU still lists that no one reports in: retired currencies (each replaced by another on
// the list) and units that aren't money in circulation.
const NOT_OFFERED = new Set(["ANG", "CUC", "HRK", "SLL", "XDR", "XSU", "ZWL"]);

/** ISO 4217 codes of currencies in use. */
export const CURRENCIES: readonly string[] = Intl.supportedValuesOf("currency").filter(
  (code) => !NOT_OFFERED.has(code),
);

/** "America/New_York" as people read it. */
export const timeZoneLabel = (zone: string) => zone.replaceAll("_", " ");

/** "EUR · Euro", in the reader's language where it's known. */
export function currencyLabel(code: string, locale = "en"): string {
  const name = new Intl.DisplayNames([locale], { type: "currency" }).of(code);
  return name && name !== code ? `${code} · ${name}` : code;
}

/** Owners and admins add brands; members only read. */
export function canAddBrands(role: MembershipRole): boolean {
  return role === "owner" || role === "admin";
}

export type Parsed<T, F extends string> =
  { ok: true; data: T } | { ok: false; field: F; error: string };

const Name = z.string().trim().min(1).max(200);

export type WorkspaceField = "name" | "slug";

export function parseNewWorkspace(input: {
  name: string;
  slug: string;
}): Parsed<{ name: string; slug: string }, WorkspaceField> {
  const name = Name.safeParse(input.name);
  if (!name.success)
    return { ok: false, field: "name", error: "Enter a name of up to 200 characters." };
  const slug = input.slug.trim().toLowerCase() || slugify(name.data);
  if (!SLUG_PATTERN.test(slug)) {
    return {
      ok: false,
      field: "slug",
      error:
        "Use lowercase letters, numbers and hyphens, up to 63, not starting or ending with a hyphen.",
    };
  }
  return { ok: true, data: { name: name.data, slug } };
}

export type BrandField = "name" | "timeZone" | "currency" | "businessType";

const TYPE_ERROR = "Choose what kind of business it is.";

export function parseNewBrand(input: {
  name: string;
  timeZone: string;
  currency: string;
  businessType: string;
}): Parsed<
  {
    name: string;
    reportingTimeZone: string;
    reportingCurrency: string;
    businessType: BusinessType;
  },
  BrandField
> {
  const name = Name.safeParse(input.name);
  if (!name.success)
    return { ok: false, field: "name", error: "Enter a name of up to 200 characters." };
  if (!TIME_ZONES.includes(input.timeZone)) {
    return { ok: false, field: "timeZone", error: "Choose a time zone from the list." };
  }
  const currency = input.currency.trim().toUpperCase();
  if (!CURRENCIES.includes(currency)) {
    return { ok: false, field: "currency", error: "Choose a currency from the list." };
  }
  if (!isBusinessType(input.businessType)) {
    return { ok: false, field: "businessType", error: TYPE_ERROR };
  }
  return {
    ok: true,
    data: {
      name: name.data,
      reportingTimeZone: input.timeZone,
      reportingCurrency: currency,
      businessType: input.businessType,
    },
  };
}

/** The brand settings form: its name and kind of business. */
export function parseBrandSettings(input: {
  name: string;
  businessType: string;
}): Parsed<{ name: string; businessType: BusinessType }, "name" | "businessType"> {
  const name = Name.safeParse(input.name);
  if (!name.success)
    return { ok: false, field: "name", error: "Enter a name of up to 200 characters." };
  if (!isBusinessType(input.businessType)) {
    return { ok: false, field: "businessType", error: TYPE_ERROR };
  }
  return { ok: true, data: { name: name.data, businessType: input.businessType } };
}
