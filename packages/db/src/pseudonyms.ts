// Erasing a person Backcast knows only by pseudonym (ADR 0034): Shopify's customers/redact. The
// pseudonym is kept on its own, so a later read of the person lands them as nobody; every row
// already landed is nulled where it sits, in raw and in the warehouse. Run inside withWorkspace:
// RLS keeps it to the workspace whose key made the pseudonym.
import { sql } from "drizzle-orm";
import { pseudonymErasures } from "./schema/pseudonym-erasures.ts";
import type { ScopedTx } from "./tenant.ts";

const PSEUDONYM = /^[0-9a-f]{64}$/;

function checked(pseudonym: string): string {
  if (!PSEUDONYM.test(pseudonym)) throw new Error("not a pseudonym");
  return pseudonym;
}

/** What an erasure changed: the person's orders, sale lines and raw rows. */
export interface ErasedCustomer {
  orders: number;
  sales: number;
  raw: number;
}

/**
 * Erases a Shopify customer by their pseudonym in the workspace: remembers it, so rows landed
 * later are scrubbed, and nulls it on every order, sale line and raw row that holds it. The raw rows
 * are found through the warehouse, by each keyed order's connection and id (their group key), so no
 * raw table scan; a test order, which the warehouse never loads, lands with no key at all.
 */
export async function eraseShopifyCustomer(
  tx: ScopedTx,
  pseudonym: string,
): Promise<ErasedCustomer> {
  const key = checked(pseudonym);
  await tx
    .insert(pseudonymErasures)
    .values({ workspaceId: sql`app_workspace_id()`, pseudonym: key })
    .onConflictDoNothing();
  const raw = await tx.execute(sql`
    update raw.records r
       set payload = r.payload || jsonb_build_object('customerKey', null)
      from (
        select connection_id, order_id from wh.shopify_orders where customer_key = ${key}
        union
        select connection_id, order_id from wh.shopify_sales where customer_key = ${key}
      ) keyed
     where r.connection_id = keyed.connection_id
       and r.stream in ('orders', 'sales')
       and r.group_key = keyed.order_id
       and r.payload ->> 'customerKey' = ${key}`);
  const orders = await tx.execute(
    sql`update wh.shopify_orders set customer_key = null where customer_key = ${key}`,
  );
  const sales = await tx.execute(
    sql`update wh.shopify_sales set customer_key = null where customer_key = ${key}`,
  );
  return { orders: orders.rowCount ?? 0, sales: sales.rowCount ?? 0, raw: raw.rowCount ?? 0 };
}

/** How many of the workspace's Shopify orders hold this pseudonym: a data request's answer. */
export async function shopifyCustomerOrders(tx: ScopedTx, pseudonym: string): Promise<number> {
  const key = checked(pseudonym);
  const result = await tx.execute<{ n: number }>(
    sql`select count(*)::int as n from wh.shopify_orders where customer_key = ${key}`,
  );
  return result.rows[0]?.n ?? 0;
}

/** The workspace's erased pseudonyms, for scrubbing rows as they land. */
export async function erasedPseudonyms(tx: ScopedTx): Promise<ReadonlySet<string>> {
  const rows = await tx.select({ p: pseudonymErasures.pseudonym }).from(pseudonymErasures);
  return new Set(rows.map((r) => r.p));
}
