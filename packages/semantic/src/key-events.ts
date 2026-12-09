// The GA4 key events a brand's analytics reported, so its settings can offer them as leads.
import { connections, webKeyEventDaily, type ScopedTx } from "@backcast/db";
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";

export interface KeyEventSeen {
  name: string;
  /** Key events of this name over the days looked at, as GA4 counted them. */
  count: number;
}

/**
 * The key event names the brand's GA4 accounts in reports recorded over the last `days` days
 * (90 by default), most frequent first. Run inside the brand's workspace: RLS keeps it there.
 */
export async function listKeyEvents(
  tx: ScopedTx,
  brandId: string,
  opts: { now?: Date; days?: number } = {},
): Promise<KeyEventSeen[]> {
  const since = new Date((opts.now ?? new Date()).getTime() - (opts.days ?? 90) * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const ids = tx
    .select({ id: connections.id })
    .from(connections)
    .where(and(eq(connections.brandId, brandId), eq(connections.inReports, true)));
  const total = sql<string>`sum(${webKeyEventDaily.keyEvents})`;
  const rows = await tx
    .select({ name: webKeyEventDaily.eventName, count: total })
    .from(webKeyEventDaily)
    .where(and(inArray(webKeyEventDaily.connectionId, ids), gte(webKeyEventDaily.date, since)))
    .groupBy(webKeyEventDaily.eventName)
    .orderBy(desc(total), webKeyEventDaily.eventName);
  return rows.map((r) => ({ name: r.name, count: Number(r.count) }));
}
