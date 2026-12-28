// What kind of business a brand is, as the forms say it. Safe in the browser: it imports only a
// type from the database package.
import type { BusinessType } from "@backcast/db";

export type { BusinessType };

/** In the order the forms offer them; the same values as the column's check (migration 0018). */
export const BUSINESS_TYPE_OPTIONS = [
  "online_store",
  "lead_generation",
  "both",
] as const satisfies readonly BusinessType[];

export const BUSINESS_TYPE_COPY: Record<BusinessType, { label: string; help: string }> = {
  online_store: {
    label: "Online store",
    help: "Sells online. Revenue and orders lead the Overview.",
  },
  lead_generation: {
    label: "Lead generation",
    help: "Wins customers through inquiries, calls or form fills. Leads lead the Overview.",
  },
  both: { label: "Both", help: "Sells online and generates leads. The Overview shows both." },
};

export function isBusinessType(value: string): value is BusinessType {
  return (BUSINESS_TYPE_OPTIONS as readonly string[]).includes(value);
}

/** The two halves a brand can have. The Conversions page adds or removes each; a brand keeps at least one. */
export type BrandPart = "sales" | "leads";

export const hasSales = (t: BusinessType) => t !== "lead_generation";
export const hasLeads = (t: BusinessType) => t !== "online_store";

/** The business type with a part added or removed; null when that would leave the brand empty. */
export function withPart(t: BusinessType, part: BrandPart, on: boolean): BusinessType | null {
  const sales = part === "sales" ? on : hasSales(t);
  const leads = part === "leads" ? on : hasLeads(t);
  if (sales && leads) return "both";
  if (sales) return "online_store";
  if (leads) return "lead_generation";
  return null;
}

/** What each type's Dashboard starter is for, in a sentence. */
export const STARTER_FOR: Record<BusinessType, string> = {
  online_store: "an online store",
  lead_generation: "lead generation",
  both: "online sales and leads",
};

/** What adding or removing a half did, for the toast. */
export const partChanged = (part: BrandPart, on: boolean) =>
  `${part === "sales" ? "Online sales" : "Leads"} ${on ? "added" : "removed"}.`;

export function isBrandPart(value: string): value is BrandPart {
  return value === "sales" || value === "leads";
}
