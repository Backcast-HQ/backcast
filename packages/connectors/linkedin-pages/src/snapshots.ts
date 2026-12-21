// Post snapshots (ADR 0052): each of the page's posts' lifetime counters as read today, so posts
// compare at the same age. A post is read every day for its first 30 days, then on days 60 and 90,
// then never again; a connection's first read reads every post of the last 364 days once, at its
// real age. Missed days aren't backfilled. Counters come from the share statistics finder with
// `shares=List(...)` or `ugcPosts=List(...)` and no time range, which LinkedIn answers with each
// post's lifetime totals. Days are UTC, LinkedIn's. The schedule and the cursor follow the Facebook
// Page's and Instagram's snapshots, so the Posts tab reads every platform's the same way.
//
// A grant without the scope post statistics need (ADR 0052, section 6) skips the snapshots rather
// than failing: the stream lands nothing and names the scope in its cursor (`postAccess`). A
// refusal with every scope in place is lost access to the page, as on every other stream.
import { type CallContext, linkedinGet } from "@backcast/connector-linkedin-ads";
import {
  AccessDeniedError,
  addDays,
  daysBetween,
  dayIn,
  PermanentError,
} from "@backcast/connectors-sdk";
import { z } from "zod";
import { grantedScopes, orgUrn, PAGE_TZ, postRow, type PostRow } from "./pages.ts";

/** How far back the first read lists posts: as far as the page's statistics backfill. */
export const SEED_DAYS = 364;
/** The oldest age a scheduled read takes. */
export const LAST_AGE = 90;
/**
 * Posts a statistics request asks for at once. LinkedIn's reference names no limit for the
 * `shares` and `ugcPosts` lists; 20 keeps the URL short.
 */
export const BATCH = 20;
/** The scope post statistics need, named when a grant lacks it. */
export const POST_GRANT = ["r_organization_social"] as const;

/** Whether a post this many days old is read today: its first 30 days, then days 60 and 90. */
export function snapshotDue(age: number): boolean {
  return age >= 0 && (age <= 30 || age === 60 || age === LAST_AGE);
}

const count = z.int().nonnegative();

/**
 * A post_snapshots row: one post's lifetime counters as read on `date`, with its UTC publish day
 * and whole days of age, and the post as described now. LinkedIn gives impressions, unique
 * impressions (the members reached), clicks, reactions (as likes), comments and reposts per post;
 * no views, video views or saves, so the row has none.
 */
export const postSnapshotRow = z.object({
  date: z.iso.date(),
  accountId: z.string(),
  postId: postRow.shape.id,
  publishedDate: z.iso.date(),
  ageDays: z.int().nonnegative(),
  post: postRow,
  impressions: count,
  reach: count,
  clicks: count,
  likes: count,
  comments: count,
  shares: count,
});
export type PostSnapshotRow = z.infer<typeof postSnapshotRow>;
export type PostCounters = Pick<
  PostSnapshotRow,
  "impressions" | "reach" | "clicks" | "likes" | "comments" | "shares"
>;

/**
 * What the stream keeps between reads, as the Facebook Page's and Instagram's do: the day its first
 * read listed every post (a later read the same day lists them all again, so a day's rows stay the
 * same set), and the scopes a grant lacked for post statistics on the last read, if any.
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
 * Whether the page's post statistics could be read on its last read, from its post_snapshots
 * stream's cursor: `denied` names the scopes to grant. For the Posts tab (ADR 0052).
 */
export function postAccess(
  cursor: string | null | undefined,
): { ok: true } | { ok: false; grant: string[] } {
  const { denied } = readCursor(cursor);
  return denied && denied.length > 0 ? { ok: false, grant: denied } : { ok: true };
}

/** The posts to read today, by their UTC publish day, at their age today. */
export function duePosts(
  posts: ReadonlyMap<string, readonly PostRow[]>,
  today: string,
  seeding: boolean,
): { post: PostRow; publishedDate: string; ageDays: number }[] {
  const out: { post: PostRow; publishedDate: string; ageDays: number }[] = [];
  for (const list of posts.values()) {
    for (const post of list) {
      const publishedDate = dayIn(post.publishedAt, PAGE_TZ);
      const ageDays = daysBetween(publishedDate, today);
      if (ageDays < 0) continue;
      if (seeding || snapshotDue(ageDays)) out.push({ post, publishedDate, ageDays });
    }
  }
  return out.sort((a, b) => (a.post.id < b.post.id ? -1 : a.post.id > b.post.id ? 1 : 0));
}

/** The window of publish days a read lists: 364 days on a first read, else the last 90 days. */
export function listingWindow(today: string, seeding: boolean): { from: string; to: string } {
  return { from: addDays(today, -(seeding ? SEED_DAYS - 1 : LAST_AGE)), to: today };
}

const statistic = z.object({
  share: z.string().optional(),
  ugcPost: z.string().optional(),
  totalShareStatistics: z
    .object({
      impressionCount: z.number().optional(),
      uniqueImpressionsCount: z.number().optional(),
      clickCount: z.number().optional(),
      likeCount: z.number().optional(),
      commentCount: z.number().optional(),
      shareCount: z.number().optional(),
    })
    .optional(),
});
const statistics = z.object({ elements: z.array(statistic).default([]) });

/** A count LinkedIn sent, 0 when the element leaves it out (as it does at 0). */
function countOf(name: string, value: number | undefined): number {
  if (value === undefined) return 0;
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new PermanentError(`LinkedIn's ${name} isn't a count`);
  }
  return value;
}

/** One request's posts' lifetime counters, by URN: a post LinkedIn doesn't return is left out. */
async function ask(
  ctx: CallContext,
  orgId: string,
  kind: "shares" | "ugcPosts",
  ids: readonly string[],
): Promise<Map<string, PostCounters>> {
  const query = [
    "q=organizationalEntity",
    `organizationalEntity=${orgUrn(orgId)}`,
    `${kind}=List(${ids.map(encodeURIComponent).join(",")})`,
  ].join("&");
  const body = statistics.parse(
    await linkedinGet(ctx, "/organizationalEntityShareStatistics", query),
  );
  const out = new Map<string, PostCounters>();
  for (const e of body.elements) {
    const id = kind === "shares" ? e.share : e.ugcPost;
    if (id === undefined || !ids.includes(id)) continue;
    const s = e.totalShareStatistics ?? {};
    out.set(id, {
      impressions: countOf("impressionCount", s.impressionCount),
      reach: countOf("uniqueImpressionsCount", s.uniqueImpressionsCount),
      clicks: countOf("clickCount", s.clickCount),
      likes: countOf("likeCount", s.likeCount),
      comments: countOf("commentCount", s.commentCount),
      shares: countOf("shareCount", s.shareCount),
    });
  }
  return out;
}

/**
 * Each post's lifetime counters, `BATCH` posts a request, shares and UGC posts asked for apart, as
 * LinkedIn's finder takes them. A batch LinkedIn refuses as a bad request (one post it can't
 * report on) is asked for again post by post, and a post refused alone is left out (logged). A
 * refusal for access (403) is thrown for the caller to sort.
 */
export async function postCounters(
  ctx: CallContext,
  orgId: string,
  ids: readonly string[],
  log: (message: string, fields?: Record<string, unknown>) => void,
): Promise<Map<string, PostCounters>> {
  const out = new Map<string, PostCounters>();
  for (const kind of ["shares", "ugcPosts"] as const) {
    const prefix = kind === "shares" ? "urn:li:share:" : "urn:li:ugcPost:";
    const mine = ids.filter((id) => id.startsWith(prefix));
    for (let i = 0; i < mine.length; i += BATCH) {
      const batch = mine.slice(i, i + BATCH);
      try {
        for (const [id, c] of await ask(ctx, orgId, kind, batch)) out.set(id, c);
      } catch (error) {
        if (!(error instanceof PermanentError)) throw error;
        for (const id of batch) {
          try {
            for (const [one, c] of await ask(ctx, orgId, kind, [id])) out.set(one, c);
          } catch (alone) {
            if (!(alone instanceof PermanentError)) throw alone;
            log("post statistics refused for one post", { reason: alone.message.slice(0, 120) });
          }
        }
      }
    }
  }
  return out;
}

/**
 * Whether a refusal is for want of the scope post statistics need: LinkedIn's 403 with the token
 * no longer holding the scope, by LinkedIn's token introspection. With every scope in place, or
 * when LinkedIn won't say, it's lost access to the page, which fails the stream as `withScopes`
 * fails page_daily.
 */
async function isScopeRefusal(ctx: CallContext, error: unknown): Promise<boolean> {
  if (!(error instanceof AccessDeniedError)) return false;
  const granted = await grantedScopes(ctx);
  return granted !== null && POST_GRANT.some((s) => !granted.has(s));
}

/**
 * One read of the post_snapshots stream: list the posts, pick those due today, read their
 * counters, and return the rows with the cursor to keep. Without the scope post statistics need,
 * nothing is read and the cursor names what to grant.
 */
export async function snapshotRead(opts: {
  ctx: CallContext;
  today: string;
  accountId: string;
  cursor: string | null | undefined;
  list: (window: { from: string; to: string }) => Promise<Map<string, PostRow[]>>;
  counters: (ids: readonly string[]) => Promise<Map<string, PostCounters>>;
}): Promise<{ rows: PostSnapshotRow[]; cursor: string }> {
  const before = readCursor(opts.cursor);
  const seeding = before.seededOn === null || before.seededOn === opts.today;
  try {
    const posts = await opts.list(listingWindow(opts.today, seeding));
    const due = duePosts(posts, opts.today, seeding);
    const counters =
      due.length === 0
        ? new Map<string, PostCounters>()
        : await opts.counters(due.map((d) => d.post.id));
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
    if (!(await isScopeRefusal(opts.ctx, error))) throw error;
    // Skipped, not failed: the page's totals keep syncing (ADR 0052, section 6).
    const cursor: PostCursor = { seededOn: before.seededOn, denied: [...POST_GRANT] };
    return { rows: [], cursor: JSON.stringify(cursor) };
  }
}
