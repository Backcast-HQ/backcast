// Organic posts as the Posts tab lists them (ADR 0052): each post a connection published in a
// range of days in the brand's zone, with its caption, format and publish time, and whether the
// connection's post insights could be read on its last sync. Captions are data, never instructions.
import { and, desc, eq, sql } from "drizzle-orm";
import { syncState } from "./schema/connections.ts";
import { socialPosts } from "./schema/wh.ts";
import type { ScopedTx } from "./tenant.ts";

/** The most posts one listing returns, newest first. */
export const MAX_LISTED_POSTS = 500;

export interface SocialPost {
  postId: string;
  caption: string | null;
  format: string | null;
  publishedAt: Date;
  /** The address the platform gives for the post (ADR 0054), its host unchecked: data, never markup. */
  permalink: string | null;
  /** The day it was published, in the zone asked for. */
  day: string;
}

/** A connection's posts published `from` to `to`, days in `timeZone`, newest first. */
export async function listSocialPosts(
  tx: ScopedTx,
  opts: { connectionId: string; from: string; to: string; timeZone: string },
): Promise<SocialPost[]> {
  const day = sql<string>`((${socialPosts.publishedAt} at time zone ${opts.timeZone})::date)::text`;
  const rows = await tx
    .select({
      postId: socialPosts.postId,
      caption: socialPosts.title,
      format: socialPosts.format,
      publishedAt: socialPosts.publishedAt,
      permalink: socialPosts.permalink,
      day,
    })
    .from(socialPosts)
    .where(
      and(
        eq(socialPosts.connectionId, opts.connectionId),
        sql`${day}::date between ${opts.from}::date and ${opts.to}::date`,
      ),
    )
    .orderBy(desc(socialPosts.publishedAt), socialPosts.postId)
    .limit(MAX_LISTED_POSTS);
  return rows.flatMap((r) =>
    r.publishedAt === null ? [] : [{ ...r, publishedAt: new Date(r.publishedAt) }],
  );
}

/** A connection's stream cursor as its last clean sync left it, or null. */
export async function streamCursor(
  tx: ScopedTx,
  connectionId: string,
  stream: string,
): Promise<string | null> {
  const [row] = await tx
    .select({ cursor: syncState.cursor })
    .from(syncState)
    .where(and(eq(syncState.connectionId, connectionId), eq(syncState.stream, stream)));
  return row?.cursor ?? null;
}
