// The unsubscribe link in email a plugin sends outside the workspace (ADR 0059): what its page may
// say, and the opt-out itself. As backcast_system, since the reader has no account and no
// workspace. The token is the whole of the access; it names no address and neither does the row.
import { and, eq, isNull } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { secretMatches } from "./api-keys.ts";
import { outsideRecipients } from "./schema/plugin-emails.ts";
import { workspaces } from "./schema/tenancy.ts";
import { parseShareToken } from "./share-links.ts";

/** What an unsubscribe link's page may show. */
export interface UnsubscribeView {
  /** The workspace the email came from. */
  workspaceId: string;
  /** Its name, as the email's footer said it. */
  workspaceName: string;
  unsubscribed: boolean;
}

export interface UnsubscribeStore {
  /** The email a link is for, or null when it isn't a link. Changes nothing. */
  view(token: string): Promise<UnsubscribeView | null>;
  /** Stops this kind of email to the link's address. False when it isn't a link; true again after. */
  stop(token: string): Promise<boolean>;
}

/** Compared against when no link is found: the hash of no secret anyone can present. */
const NO_HASH = "0".repeat(64);

export function unsubscribeStore(db: NodePgDatabase): UnsubscribeStore {
  const r = outsideRecipients;
  const find = async (token: string) => {
    const parsed = parseShareToken(token);
    if (!parsed) return null;
    const [row] = await db
      .select({
        id: r.id,
        secretHash: r.secretHash,
        unsubscribedAt: r.unsubscribedAt,
        workspaceId: r.workspaceId,
        workspaceName: workspaces.name,
      })
      .from(r)
      .innerJoin(workspaces, eq(workspaces.id, r.workspaceId))
      .where(eq(r.id, parsed.linkId));
    const matches = secretMatches(parsed.secret, row?.secretHash ?? NO_HASH);
    return row && matches ? row : null;
  };
  return {
    async view(token) {
      const row = await find(token);
      if (!row) return null;
      const { workspaceId, workspaceName, unsubscribedAt } = row;
      return { workspaceId, workspaceName, unsubscribed: unsubscribedAt !== null };
    },
    async stop(token) {
      const row = await find(token);
      if (!row) return false;
      await db
        .update(r)
        .set({ unsubscribedAt: new Date() })
        .where(and(eq(r.id, row.id), isNull(r.unsubscribedAt)));
      return true;
    },
  };
}
