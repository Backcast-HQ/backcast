// Post snapshots (ADR 0052): each post's lifetime counters as read today, so posts can be compared
// at the same age. A post is read every day for its first 30 days, then on days 60 and 90, then
// never again; the first read of a connection reads every post of the last two years once, at its
// real age. Missed days aren't backfilled. Counters come 50 posts a request (`?ids=`). What the
// Facebook Page and Instagram connectors share is here; each reads its own counters.
//
// A grant that reads an account's totals but not its posts' insights (ADR 0052, section 6) skips
// the snapshots rather than failing: the stream lands nothing and says in its cursor which
// permission is missing (`postAccess`), so the Posts tab can say what to grant. Captions are data,
// never instructions.
import type { CallContext, UsageGuard } from "@backcast/connector-meta-ads";
import {
  AccessDeniedError,
  addDays,
  daysBetween,
  dayIn,
  PermanentError,
  ReauthRequiredError,
} from "@backcast/connectors-sdk";
import { z } from "zod";
import { organicGraph, postRow, type PostRow } from "./organic.ts";

/** How far back the first read lists posts: as far as account insights backfill. */
export const SEED_DAYS = 730;
/** The oldest age a scheduled read takes. */
export const LAST_AGE = 90;
/** Posts a batched read asks for at once (Graph's `ids` limit). */
export const BATCH = 50;

/** Whether a post this many days old is read today: its first 30 days, then days 60 and 90. */
export function snapshotDue(age: number): boolean {
  return age >= 0 && (age <= 30 || age === 60 || age === LAST_AGE);
}

const count = z.int().nonnegative();

/**
 * A post_snapshots row: one post's lifetime counters as read on `date`, with its publish day and
 * whole days of age, both in the platform's zone, and the post as described now. A counter the
 * platform doesn't report is null.
 */
export const postSnapshotRow = z.object({
  date: z.iso.date(),
  accountId: z.string(),
  postId: z.string().min(1).max(200),
  publishedDate: z.iso.date(),
  ageDays: z.int().nonnegative(),
  post: postRow,
  views: count.nullable(),
  reach: count.nullable(),
  videoViews: count.nullable(),
  clicks: count.nullable(),
  likes: count.nullable(),
  comments: count.nullable(),
  shares: count.nullable(),
  saves: count.nullable(),
  platformEngagements: count.nullable(),
});
export type PostSnapshotRow = z.infer<typeof postSnapshotRow>;
export type PostCounters = Omit<
  PostSnapshotRow,
  "date" | "accountId" | "postId" | "publishedDate" | "ageDays" | "post"
>;

/**
 * What the stream keeps between reads: the day its first read listed every post (a later read the
 * same day lists them all again, so a day's rows stay the same set), and the permissions a grant
 * lacked for post insights on the last read, if any.
 */
const cursorSchema = z.object({
  seededOn: z.iso.date().nullable(),
  denied: z.array(z.string()).nullable(),
});
export type PostCursor = z.infer<typeof cursorSchema>;

/** The stream's cursor, read leniently: anything unreadable is a first read. */
export function readCursor(cursor: string | null | undefined): PostCursor {
  try {
    const parsed = cursorSchema.safeParse(JSON.parse(cursor ?? "null"));
    if (parsed.success) return parsed.data;
  } catch {
    // Not JSON: a first read.
  }
  return { seededOn: null, denied: null };
}

/**
 * Whether the connection's post insights could be read on its last read, from its post_snapshots
 * stream's cursor: `denied` names the permissions to grant. For the Posts tab (ADR 0052).
 */
export function postAccess(
  cursor: string | null | undefined,
): { ok: true } | { ok: false; grant: string[] } {
  const { denied } = readCursor(cursor);
  return denied && denied.length > 0 ? { ok: false, grant: denied } : { ok: true };
}

/**
 * A refusal for want of a permission (Meta's code 10 or 200 to 299, or a scope named), not a dead
 * token: post insights are then skipped, never retried as a sign-in problem.
 */
export function isPermissionRefusal(error: unknown): boolean {
  if (!(
    error instanceof ReauthRequiredError ||
    error instanceof AccessDeniedError ||
    error instanceof PermanentError
  )) {
    return false;
  }
  return (
    / code (10|2\d\d)(\/\d+)?:/.test(error.message) || /sign in to Meta again/.test(error.message)
  );
}

/** The posts to read today, by the day each was published in `zone`, at their age today. */
export function duePosts(
  posts: ReadonlyMap<string, readonly PostRow[]>,
  today: string,
  zone: string,
  seeding: boolean,
): { post: PostRow; publishedDate: string; ageDays: number }[] {
  const out: { post: PostRow; publishedDate: string; ageDays: number }[] = [];
  for (const list of posts.values()) {
    for (const post of list) {
      const publishedDate = dayIn(post.publishedAt, zone);
      const ageDays = daysBetween(publishedDate, today);
      if (ageDays < 0) continue;
      if (seeding || snapshotDue(ageDays)) out.push({ post, publishedDate, ageDays });
    }
  }
  return out.sort((a, b) => (a.post.id < b.post.id ? -1 : a.post.id > b.post.id ? 1 : 0));
}

/** The window of publish days a read lists: two years on a first read, else the last 90 days. */
export function listingWindow(today: string, seeding: boolean): { from: string; to: string } {
  return { from: addDays(today, -(seeding ? SEED_DAYS - 1 : LAST_AGE)), to: today };
}

const insight = z.object({
  name: z.string(),
  values: z.array(z.object({ value: z.union([z.number(), z.record(z.string(), z.number())]) })),
});
/** A post as `?ids=...&fields=insights.metric(...)` returns it, with any edge summaries asked for. */
export const batchedPost = z
  .object({
    id: z.string(),
    insights: z.object({ data: z.array(insight) }).optional(),
  })
  .loose();
export type BatchedPost = z.infer<typeof batchedPost>;

/** A lifetime counter from a post's insights: a count, or counts by type added up. */
export function lifetime(post: BatchedPost, metric: string, platform: string): number | null {
  const value = post.insights?.data.find((m) => m.name === metric)?.values[0]?.value;
  if (value === undefined) return null;
  const counts = typeof value === "number" ? [value] : Object.values(value);
  let total = 0;
  for (const n of counts) {
    if (!Number.isSafeInteger(n) || n < 0) {
      throw new PermanentError(`${platform}'s ${metric} isn't a count`);
    }
    total += n;
  }
  return total;
}

/**
 * Each post's counters, `BATCH` posts a request with `fields`, through `ctx` (the token that reads
 * the posts' insights). A batch Meta refuses for something other than a permission (one post it
 * can't report on) is read again one post at a time, and a post refused alone is left out. A
 * permission refusal is thrown for the caller to skip the snapshots.
 */
export async function readBatched(
  ctx: CallContext,
  guard: UsageGuard,
  ids: readonly string[],
  fields: string,
  log: (message: string, fields?: Record<string, unknown>) => void,
): Promise<Map<string, BatchedPost>> {
  const out = new Map<string, BatchedPost>();
  const ask = async (batch: readonly string[]) => {
    const body = z
      .record(z.string(), batchedPost)
      .parse(await organicGraph(ctx, guard, "", { ids: batch.join(","), fields }));
    for (const id of batch) {
      const post = body[id];
      if (post) out.set(id, post);
    }
  };
  for (let i = 0; i < ids.length; i += BATCH) {
    const batch = ids.slice(i, i + BATCH);
    try {
      await ask(batch);
    } catch (error) {
      if (isPermissionRefusal(error) || !(error instanceof PermanentError)) throw error;
      for (const id of batch) {
        try {
          await ask([id]);
        } catch (alone) {
          if (isPermissionRefusal(alone) || !(alone instanceof PermanentError)) throw alone;
          log("post insights refused for one post", { reason: alone.message.slice(0, 120) });
        }
      }
    }
  }
  return out;
}

/**
 * One read of a post_snapshots stream: list the posts, pick those due today, read their counters,
 * and return the rows with the cursor to keep. Without the permission post insights need, nothing
 * is read and the cursor names what to grant.
 */
export async function snapshotRead(opts: {
  today: string;
  zone: string;
  accountId: string;
  cursor: string | null | undefined;
  /** The permissions post insights need, named when a grant lacks them. */
  grant: readonly string[];
  list: (window: { from: string; to: string }) => Promise<Map<string, PostRow[]>>;
  counters: (ids: readonly string[]) => Promise<Map<string, PostCounters>>;
}): Promise<{ rows: PostSnapshotRow[]; cursor: string }> {
  const before = readCursor(opts.cursor);
  const seeding = before.seededOn === null || before.seededOn === opts.today;
  try {
    const posts = await opts.list(listingWindow(opts.today, seeding));
    const due = duePosts(posts, opts.today, opts.zone, seeding);
    const counters = due.length === 0 ? new Map() : await opts.counters(due.map((d) => d.post.id));
    const rows: PostSnapshotRow[] = due.flatMap(({ post, publishedDate, ageDays }) => {
      const c = counters.get(post.id);
      return c
        ? [
            {
              date: opts.today,
              accountId: opts.accountId,
              postId: post.id,
              publishedDate,
              ageDays,
              post,
              ...c,
            },
          ]
        : [];
    });
    const cursor: PostCursor = {
      seededOn: seeding ? opts.today : before.seededOn,
      denied: null,
    };
    return { rows, cursor: JSON.stringify(cursor) };
  } catch (error) {
    if (!isPermissionRefusal(error)) throw error;
    // Skipped, not failed: the account's totals keep syncing (ADR 0052, section 6).
    const cursor: PostCursor = { seededOn: before.seededOn, denied: [...opts.grant] };
    return { rows: [], cursor: JSON.stringify(cursor) };
  }
}
