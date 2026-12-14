// Whether a person has closed the first-login walkthrough (migration 0055, issue #185). It's their
// own, whatever workspace they're in, so both run under TenantDatabase.withUser: the users table's
// self policy shows and changes only the signed-in person's row.
import { and, eq, isNull, sql } from "drizzle-orm";
import { users } from "./schema/tenancy.ts";
import type { TenantDatabase } from "./tenant.ts";

/** Whether they've closed the walkthrough. Someone not found (gone, or not them) counts as seen. */
export async function walkthroughSeen(tenant: TenantDatabase, userId: string): Promise<boolean> {
  const [row] = await tenant.withUser(userId, (tx) =>
    tx.select({ seenAt: users.walkthroughSeenAt }).from(users).where(eq(users.id, userId)),
  );
  return row ? row.seenAt !== null : true;
}

/** Notes that they've closed it, the first time only. True when this call wrote it. */
export async function markWalkthroughSeen(
  tenant: TenantDatabase,
  userId: string,
): Promise<boolean> {
  const rows = await tenant.withUser(userId, (tx) =>
    tx
      .update(users)
      .set({ walkthroughSeenAt: sql`now()` })
      .where(and(eq(users.id, userId), isNull(users.walkthroughSeenAt)))
      .returning({ id: users.id }),
  );
  return rows.length > 0;
}
