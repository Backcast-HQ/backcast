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

/** One lock per workspace between erasures (exclusive) and landings (shared). */
const erasureLock = sql`hashtextextended('erasures:' || app_workspace_id()::text, 0)`;

/**
 * Erases a Shopify customer by their pseudonym in the workspace: remembers it, so rows landed
 * later are scrubbed, and nulls it on every order, sale line and raw row that holds it. Raw rows
 * are found by their own payload (an index from migration 0070), so one landed mid-sync, whose
 * warehouse load failed, or older than the warehouse keeps, is erased too. It waits for landings
 * in flight to commit first, and one after it sees the pseudonym (see erasedPseudonyms).
 */
export async function eraseShopifyCustomer(
  tx: ScopedTx,
  pseudonym: string,
): Promise<ErasedCustomer> {
  const key = checked(pseudonym);
  await tx.execute(sql`select pg_advisory_xact_lock(${erasureLock})`);
  await tx
    .insert(pseudonymErasures)
    .values({ workspaceId: sql`app_workspace_id()`, pseudonym: key })
    .onConflictDoNothing();
  const raw = await tx.execute(sql`
    update raw.records
       set payload = payload || jsonb_build_object('customerKey', null)
     where stream in ('orders', 'sales')
       and payload ? 'customerKey'
       and payload ->> 'customerKey' = ${key}`);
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

/**
 * The workspace's erased pseudonyms, for scrubbing rows as they land. Holds a shared lock for the
 * rest of the transaction, so an erasure (which takes it exclusively) waits for loads in flight to
 * commit, and a load after it sees the pseudonym: none lands between the two.
 */
export async function erasedPseudonyms(tx: ScopedTx): Promise<ReadonlySet<string>> {
  await tx.execute(sql`select pg_advisory_xact_lock_shared(${erasureLock})`);
  const rows = await tx.select({ p: pseudonymErasures.pseudonym }).from(pseudonymErasures);
  return new Set(rows.map((r) => r.p));
}

/** A payload with every top-level value that is an erased pseudonym set to null. */
export function scrubErased<T extends Record<string, unknown>>(
  payload: T,
  erased: ReadonlySet<string>,
): T {
  const entries = Object.entries(payload);
  if (!entries.some(([, v]) => typeof v === "string" && erased.has(v))) return payload;
  return Object.fromEntries(
    entries.map(([k, v]) => [k, typeof v === "string" && erased.has(v) ? null : v]),
  ) as T;
}
