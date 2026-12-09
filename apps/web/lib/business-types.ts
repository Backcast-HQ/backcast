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
    help: "Wins customers through enquiries, calls or form fills. Leads lead the Overview.",
  },
  both: { label: "Both", help: "Sells online and generates leads. The Overview shows both." },
};

export function isBusinessType(value: string): value is BusinessType {
  return (BUSINESS_TYPE_OPTIONS as readonly string[]).includes(value);
}
