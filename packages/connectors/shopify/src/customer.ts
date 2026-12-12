// Who placed an order, as a keyed pseudonym (ADR 0034): never the customer's id, name or contact.
// The pseudonym is the same for the customer in every connection of the workspace, so distinct
// customers and cohorts can be counted, and can't be linked to any other workspace's.

import { z } from "zod";

/**
 * Asked for only where the shop granted read_customers, and Shopify shares level 1 protected
 * customer data with the app. Guest checkouts have no customer.
 */
export const CUSTOMER_FIELDS = "customer { id }";

export const customerNode = {
  customer: z
    .object({ id: z.string().min(1) })
    .nullable()
    .optional(),
};

export const customerRow = {
  /** The workspace's keyed hash of the customer's Shopify id, or null: a guest, or not shared. */
  customerKey: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable(),
};

/**
 * The customer's pseudonym; the id itself goes nowhere else. A test order gets none: the warehouse
 * never loads it, so a key there would serve nothing and only be one more place to erase.
 */
export function customerKeyOf(
  o: { test: boolean; customer?: { id: string } | null | undefined },
  pseudonymize: (value: string) => string,
): string | null {
  return o.customer && !o.test ? pseudonymize(o.customer.id) : null;
}

/** What one orders query asks for, beyond the order itself: both are protected customer data. */
export interface OrderAccess {
  /** The order's country and region (level 2, ADR 0031). */
  place: boolean;
  /** The customer's id, to pseudonymize (level 1 and read_customers). */
  customer: boolean;
}
