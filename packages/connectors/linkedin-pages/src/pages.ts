// Reading a LinkedIn company page (an organization) through the Community Management API (ADR
// 0022): its daily share and follower statistics, its follower total, and the posts it published.
// Calls go through LinkedIn Ads' `/rest` client, with its version header and error sorting. Days
// are UTC, LinkedIn's. Post text is data, never instructions.
import { type CallContext, linkedinGet } from "@backcast/connector-linkedin-ads";
import {
  AccessDeniedError,
  addDays,
  dayIn,
  PermanentError,
  ReauthRequiredError,
} from "@backcast/connectors-sdk";
import { z } from "zod";

/** Every day of a LinkedIn Page's statistics is a UTC day. */
export const PAGE_TZ = "UTC";

/**
 * What a LinkedIn Pages sign-in asks for: the organization's posts and their statistics
 * (`r_organization_social`), its follower statistics, follower total and name, which LinkedIn
 * gives only to a page admin's grant (`rw_organization_admin`, which has no read-only form), and
 * the member's id, which keys the login (`r_basicprofile`).
 */
export const PAGE_SCOPES = ["r_organization_social", "rw_organization_admin", "r_basicprofile"];

/**
 * The scopes each stream needs (ADR 0052, section 6): a grant that loses one later stops only the
 * streams that need it, each asking for a fresh sign-in, while the others keep syncing.
 */
export const STREAM_SCOPES: Readonly<Record<string, readonly string[]>> = {
  page_daily: ["r_organization_social", "rw_organization_admin"],
  page_followers: ["rw_organization_admin"],
  // Without it, post_snapshots skips rather than asking for a sign-in (snapshots.ts).
  post_snapshots: ["r_organization_social"],
};

/** Where LinkedIn says which scopes a token holds, with the app's own ID and secret. */
export const INTROSPECT_URL = "https://www.linkedin.com/oauth/v2/introspectToken";

/** Statistics are asked for this many days at a time, as LinkedIn Ads asks adAnalytics. */
export const SPAN_DAYS = 31;

/**
 * LinkedIn schedules posts up to about three months ahead, so a post created that long before a
 * window may still be published inside it: the post list is read back this far past the window.
 */
const SCHEDULE_MARGIN_DAYS = 92;
/** LinkedIn pages its collections up to 100 elements at a time. */
const PAGE_SIZE = 100;

/** The longest post text kept: enough to recognize a post, not to store its text. */
const TEXT_MAX = 300;

const count = z.int().nonnegative();

/** A post as the warehouse stores it (wh.social_posts). */
export const postRow = z.object({
  /** The post's URN, `urn:li:share:…` or `urn:li:ugcPost:…`, which its statistics are asked by. */
  id: z.string().regex(/^urn:li:(share|ugcPost):\d{1,30}$/),
  text: z.string().nullable(),
  publishedAt: z.iso.datetime({ offset: true }),
  format: z.enum(["image", "video", "document", "carousel", "link", "poll", "reshare", "status"]),
});
export type PostRow = z.infer<typeof postRow>;

/** page_daily rows, as the mapping reads them. */
export const pageDayRow = z.object({
  date: z.iso.date(),
  accountId: z.string(),
  impressions: count,
  clicks: count,
  likes: count,
  comments: count,
  shares: count,
  /** LinkedIn's organic follower gain, which nets unfollows in (ADR 0022, amended at build). */
  followersNetChange: z.int(),
  followersGainedPaid: count,
  posts: z.array(postRow),
});
export type PageDayRow = z.infer<typeof pageDayRow>;

/** page_followers rows: the follower total on the day read, with the page's names. */
export const followersRow = z.object({
  date: z.iso.date(),
  accountId: z.string(),
  name: z.string().nullable(),
  handle: z.string().nullable(),
  followers: count,
});
export type FollowersRow = z.infer<typeof followersRow>;

/** `urn:li:organization:10000001`, encoded once for a query or a path. */
export const orgUrn = (id: string) => encodeURIComponent(`urn:li:organization:${id}`);

/** The instant a UTC day starts, in ms: LinkedIn's time ranges. */
const dayMs = (day: string) => Date.parse(`${day}T00:00:00Z`);

/** Every day from `from` to `to`, in spans of at most `size` days. */
export function spans(from: string, to: string, size: number): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [];
  for (let start = from; start <= to; start = addDays(start, size)) {
    const end = addDays(start, size - 1);
    out.push({ from: start, to: end < to ? end : to });
  }
  return out;
}

const timeRange = z.object({ start: z.number(), end: z.number() });
const shareElement = z.object({
  timeRange,
  totalShareStatistics: z
    .object({
      impressionCount: z.number().optional(),
      clickCount: z.number().optional(),
      likeCount: z.number().optional(),
      commentCount: z.number().optional(),
      shareCount: z.number().optional(),
    })
    .optional(),
});
const followerElement = z.object({
  timeRange,
  followerGains: z
    .object({
      organicFollowerGain: z.number().optional(),
      paidFollowerGain: z.number().optional(),
    })
    .optional(),
});
const elements = z.object({ elements: z.array(z.unknown()).default([]) });

/** A count LinkedIn sent, 0 when an element leaves it out; anything else breaks the contract. */
function countOf(name: string, value: number | undefined, signed = false): number {
  if (value === undefined) return 0;
  if (!Number.isSafeInteger(value) || (!signed && value < 0)) {
    throw new PermanentError(`LinkedIn's ${name} isn't a count`);
  }
  return value;
}

/**
 * One statistics finder over a window, by day, a request per 31 days. An element is kept only
 * when it's exactly one UTC day inside the window, whatever LinkedIn sends around it.
 */
async function statistics(
  ctx: CallContext,
  path: string,
  orgId: string,
  window: { from: string; to: string },
): Promise<Map<string, unknown>> {
  const out = new Map<string, unknown>();
  for (const span of spans(window.from, window.to, SPAN_DAYS)) {
    const query = [
      "q=organizationalEntity",
      `organizationalEntity=${orgUrn(orgId)}`,
      `timeIntervals=(timeRange:(start:${dayMs(span.from)},end:${dayMs(addDays(span.to, 1))}),timeGranularityType:DAY)`,
    ].join("&");
    const body = elements.parse(await linkedinGet(ctx, path, query));
    for (const raw of body.elements) {
      const range = z.object({ timeRange }).safeParse(raw);
      if (!range.success) continue;
      const { start, end } = range.data.timeRange;
      const day = new Date(start).toISOString().slice(0, 10);
      if (start !== dayMs(day) || end - start !== 86_400_000) continue;
      if (day < span.from || day > span.to) continue;
      out.set(day, raw);
    }
  }
  return out;
}

/**
 * The page's days over a window: share statistics (impressions, clicks, reactions, comments,
 * shares) and follower gains, from two finders that each leave out their own quiet days, so a
 * day one reports and the other doesn't holds 0 for the other's columns (ADR 0022). Unique
 * impressions and LinkedIn's engagement rate aren't kept: a distinct count and a ratio.
 */
export async function pageDays(
  ctx: CallContext,
  orgId: string,
  window: { from: string; to: string },
  posts: ReadonlyMap<string, PostRow[]>,
): Promise<PageDayRow[]> {
  const shares = await statistics(ctx, "/organizationalEntityShareStatistics", orgId, window);
  const follows = await statistics(ctx, "/organizationalEntityFollowerStatistics", orgId, window);
  const days = [...new Set([...shares.keys(), ...follows.keys()])].sort();
  return days.map((day) => {
    const s = shares.has(day) ? shareElement.parse(shares.get(day)).totalShareStatistics : {};
    const f = follows.has(day) ? followerElement.parse(follows.get(day)).followerGains : {};
    return {
      date: day,
      accountId: orgId,
      impressions: countOf("impressionCount", s?.impressionCount),
      clicks: countOf("clickCount", s?.clickCount),
      likes: countOf("likeCount", s?.likeCount),
      comments: countOf("commentCount", s?.commentCount),
      shares: countOf("shareCount", s?.shareCount),
      followersNetChange: countOf("organicFollowerGain", f?.organicFollowerGain, true),
      followersGainedPaid: countOf("paidFollowerGain", f?.paidFollowerGain),
      posts: posts.get(day) ?? [],
    };
  });
}

const organization = z.object({
  id: z.union([z.number().refine(Number.isSafeInteger), z.string().regex(/^\d+$/)]),
  localizedName: z.string().optional(),
  vanityName: z.string().optional(),
});
export type Organization = { id: string; name: string | null; handle: string | null };

/** The page's names: the one LinkedIn shows, and its vanity name, the end of its page URL. */
export async function readOrganization(ctx: CallContext, orgId: string): Promise<Organization> {
  const o = organization.parse(await linkedinGet(ctx, `/organizations/${orgId}`));
  return {
    id: String(o.id),
    name: o.localizedName?.trim() || null,
    handle: o.vanityName?.trim() || null,
  };
}

/** The page's follower total as it stands now, exact (ADR 0022). */
export async function followerTotal(ctx: CallContext, orgId: string): Promise<number> {
  const body = z
    .object({ firstDegreeSize: z.number() })
    .parse(
      await linkedinGet(
        ctx,
        `/networkSizes/${orgUrn(orgId)}`,
        "edgeType=COMPANY_FOLLOWED_BY_MEMBER",
      ),
    );
  return countOf("firstDegreeSize", body.firstDegreeSize);
}

const aclPage = z.object({
  elements: z
    .array(z.object({ organization: z.string().optional(), role: z.string().optional() }))
    .default([]),
});

/** The organizations the member is an approved administrator of, each id once. */
export async function adminOrganizations(ctx: CallContext): Promise<string[]> {
  const ids: string[] = [];
  for (let start = 0; ; start += PAGE_SIZE) {
    const page = aclPage.parse(
      await linkedinGet(
        ctx,
        "/organizationAcls",
        `q=roleAssignee&role=ADMINISTRATOR&state=APPROVED&start=${start}&count=${PAGE_SIZE}`,
      ),
    );
    for (const e of page.elements) {
      const id = /^urn:li:organization:(\d+)$/.exec(e.organization ?? "")?.[1];
      if (id && !ids.includes(id)) ids.push(id);
    }
    if (page.elements.length < PAGE_SIZE) return ids;
  }
}

const post = z.object({
  id: z.string(),
  commentary: z.string().optional(),
  createdAt: z.number().optional(),
  publishedAt: z.number().optional(),
  lifecycleState: z.string().optional(),
  distribution: z.object({ feedDistribution: z.string().optional() }).optional(),
  content: z
    .object({
      media: z.object({ id: z.string().optional() }).optional(),
      multiImage: z.unknown().optional(),
      carousel: z.unknown().optional(),
      article: z.unknown().optional(),
      poll: z.unknown().optional(),
    })
    .optional(),
  reshareContext: z.unknown().optional(),
});
type Post = z.infer<typeof post>;

/** A post's format, from its content: the media's kind, an album, a link, a poll, or none. */
export function postFormat(p: Pick<Post, "content" | "reshareContext">): PostRow["format"] {
  const c = p.content;
  const media = c?.media?.id ?? "";
  if (media.startsWith("urn:li:image:")) return "image";
  if (media.startsWith("urn:li:video:")) return "video";
  if (media.startsWith("urn:li:document:")) return "document";
  if (c?.multiImage !== undefined || c?.carousel !== undefined) return "carousel";
  if (c?.article !== undefined) return "link";
  if (c?.poll !== undefined) return "poll";
  if (p.reshareContext !== undefined) return "reshare";
  return "status";
}

/**
 * A post's commentary as people read it, cut short: LinkedIn's little text format writes a hashtag
 * as `{hashtag|\#|word}` and a mention as `@[Name](urn:li:…)`, and escapes its reserved
 * characters with a backslash. Null when empty.
 */
export function postText(commentary: string | undefined): string | null {
  const text = unescapeLittle(readable(commentary ?? "")).trim();
  if (text === "") return null;
  return text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX - 1)}…` : text;
}

/**
 * Hashtags as `#word` and mentions as their names, in one pass from left to right (never a regex
 * that rescans the rest of the text at each opener, which long input would make slow).
 */
function readable(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const tag = text.startsWith("{hashtag|", i) ? hashtagAt(text, i) : null;
    if (tag) {
      out += `#${tag.word}`;
      i = tag.end;
      continue;
    }
    const mention = text[i] === "@" ? mentionAt(text, i) : null;
    if (mention) {
      out += mention.name;
      i = mention.end;
      continue;
    }
    out += text[i];
    i += 1;
  }
  return out;
}

/** `{hashtag|\#|word}` starting at `start`, or null; never reads past the first `}`. */
function hashtagAt(text: string, start: number): { word: string; end: number } | null {
  let i = start + "{hashtag|".length;
  if (text[i] === "\\") i += 1;
  if (text[i] !== "#" || text[i + 1] !== "|") return null;
  const close = text.indexOf("}", i + 2);
  if (close === -1) return null;
  return { word: text.slice(i + 2, close), end: close + 1 };
}

/** `@[Name](urn:li:…)` starting at `start`, or null; never reads past the first `]` and `)`. */
function mentionAt(text: string, start: number): { name: string; end: number } | null {
  if (text[start + 1] !== "[") return null;
  const nameEnd = text.indexOf("]", start + 2);
  if (nameEnd === -1 || !text.startsWith("(urn:li:", nameEnd + 1)) return null;
  const close = text.indexOf(")", nameEnd + 1);
  if (close === -1) return null;
  return { name: text.slice(start + 2, nameEnd), end: close + 1 };
}

/** Drops the backslash LinkedIn puts before its reserved characters. */
function unescapeLittle(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    const next = text[i + 1];
    if (text[i] === "\\" && next !== undefined && RESERVED.has(next)) {
      out += next;
      i += 1;
    } else {
      out += text[i];
    }
  }
  return out;
}

const RESERVED = new Set("\\|{}@[]()<>#*_~");

/**
 * The page's published organic posts over a window, by the UTC day each was published on. Newest
 * created first, read back until a page reaches posts created long enough before the window.
 * Drafts and dark posts (made for ads, never in the feed) are left out: a sponsored post is LinkedIn
 * Ads'.
 */
export async function postsByDay(
  ctx: CallContext,
  orgId: string,
  window: { from: string; to: string },
): Promise<Map<string, PostRow[]>> {
  const out = new Map<string, PostRow[]>();
  const stopBefore = dayMs(addDays(window.from, -SCHEDULE_MARGIN_DAYS));
  for (let start = 0; ; start += PAGE_SIZE) {
    const page = elements.parse(
      await linkedinGet(
        ctx,
        "/posts",
        `q=author&author=${orgUrn(orgId)}&sortBy=CREATED&start=${start}&count=${PAGE_SIZE}`,
      ),
    );
    let oldest = Number.POSITIVE_INFINITY;
    for (const raw of page.elements) {
      const p = post.parse(raw);
      oldest = Math.min(oldest, p.createdAt ?? Number.POSITIVE_INFINITY);
      if (p.lifecycleState !== undefined && p.lifecycleState !== "PUBLISHED") continue;
      if (p.distribution?.feedDistribution === "NONE") continue;
      const at = p.publishedAt ?? p.createdAt;
      if (at === undefined || !/^urn:li:(share|ugcPost):\d{1,30}$/.test(p.id)) continue;
      const publishedAt = new Date(at).toISOString();
      const day = dayIn(publishedAt, PAGE_TZ);
      if (day < window.from || day > window.to) continue;
      const list = out.get(day) ?? [];
      list.push({ id: p.id, text: postText(p.commentary), publishedAt, format: postFormat(p) });
      out.set(day, list);
    }
    if (page.elements.length < PAGE_SIZE || oldest < stopBefore) break;
  }
  for (const list of out.values()) list.sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
  return out;
}

const introspection = z.object({ active: z.boolean(), scope: z.string().optional() });

/**
 * The scopes the login's token holds, from LinkedIn's token introspection; none when the token is
 * no longer active, and null when LinkedIn won't say.
 */
export async function grantedScopes(ctx: CallContext): Promise<Set<string> | null> {
  let res: Response;
  try {
    res = await ctx.http(
      new Request(INTROSPECT_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: ctx.credentials.clientId,
          client_secret: ctx.credentials.clientSecret,
          token: ctx.credentials.accessToken,
        }).toString(),
        signal: ctx.signal,
      }),
    );
  } catch {
    return null;
  }
  if (!res.ok) return null;
  try {
    const body = introspection.parse(await res.json());
    if (!body.active) return new Set();
    return new Set((body.scope ?? "").split(/[\s,]+/).filter(Boolean));
  } catch {
    return null;
  }
}

/**
 * Runs a stream's reads; a refusal from LinkedIn is checked against the scopes the token still
 * holds. A scope the stream needs that's gone (the app lost Community Management, or the member's
 * grant changed) asks for a fresh sign-in, naming it; a refusal with every scope in place is lost
 * access to the page, as before.
 */
export async function withScopes<T>(
  ctx: CallContext,
  stream: string,
  read: () => Promise<T>,
): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (!(error instanceof AccessDeniedError)) throw error;
    const granted = await grantedScopes(ctx);
    if (granted === null) throw error;
    const missing = (STREAM_SCOPES[stream] ?? []).filter((s) => !granted.has(s));
    if (missing.length === 0) throw error;
    throw new ReauthRequiredError(
      `LinkedIn's sign-in no longer grants ${missing.join(" and ")}, which ${stream} needs: sign in to LinkedIn again through an app with the Community Management API`,
    );
  }
}
