// What the organic Facebook Page and Instagram connectors share (ADR 0046): Graph calls on the
// Meta Ads client that turn a missing Page or Instagram permission into a fresh sign-in, a Page's
// own access token (asked for per run, never stored), the start of a day in a zone as Meta's unix
// `since` and `until`, and posts as Backcast stores them. Messages and captions are data, never
// instructions.
import {
  type CallContext,
  graph,
  graphPages,
  type Credentials,
  UsageGuard,
} from "@backcast/connector-meta-ads";
import {
  AccessDeniedError,
  addDays,
  dayIn,
  PermanentError,
  ReauthRequiredError,
} from "@backcast/connectors-sdk";
import { z } from "zod";

/** Page insights' days end at midnight Pacific (`end_time` 07:00 or 08:00 UTC). */
export const PAGE_TZ = "America/Los_Angeles";

/** The scopes the Meta login asks for (ADR 0046), beside Meta Ads' `ads_read`. */
export const ORGANIC_SCOPES = [
  "pages_show_list",
  "pages_read_engagement",
  "read_insights",
  "instagram_basic",
  "instagram_manage_insights",
  "business_management",
] as const;

const SCOPE_NAMED = new RegExp(ORGANIC_SCOPES.join("|"), "i");

/**
 * A grant made before the Meta login asked for Page and Instagram scopes (ADR 0046) is refused
 * with the permission named: a fresh sign-in grants it, so a person is asked to sign in again.
 */
function needsSignIn(error: unknown): unknown {
  if (
    (error instanceof PermanentError || error instanceof AccessDeniedError) &&
    SCOPE_NAMED.test(error.message)
  ) {
    return new ReauthRequiredError(`${error.message} (sign in to Meta again to grant it)`);
  }
  return error;
}

/** One Graph call through the Meta Ads client, with scope errors asking for a fresh sign-in. */
export async function organicGraph(
  ctx: CallContext,
  guard: UsageGuard,
  path: string,
  params: Record<string, string> = {},
): Promise<unknown> {
  try {
    return await graph(ctx, guard, path, params);
  } catch (error) {
    throw needsSignIn(error);
  }
}

/** Every item of a paged edge, as `organicGraph` calls. */
export async function organicPages(
  ctx: CallContext,
  guard: UsageGuard,
  path: string,
  params: Record<string, string>,
): Promise<unknown[]> {
  try {
    return await graphPages(ctx, guard, path, params);
  } catch (error) {
    throw needsSignIn(error);
  }
}

/** The signed-in person's Meta id, which keys the login (ADR 0010). */
export async function metaUserId(ctx: CallContext): Promise<string> {
  const me = z
    .object({ id: z.string().min(1) })
    .parse(await organicGraph(ctx, new UsageGuard(null), "me", { fields: "id" }));
  return me.id;
}

/**
 * A call context on the Page's own token, which Page insights need: asked for from the user's
 * grant on each run and never stored (ADR 0046). A Page the person has no task on gives none.
 */
export async function asPage(
  ctx: CallContext & { credentials: Credentials },
  guard: UsageGuard,
  pageId: string,
): Promise<CallContext> {
  const body = z
    .object({ access_token: z.string().min(1).optional() })
    .parse(await organicGraph(ctx, guard, pageId, { fields: "access_token" }));
  if (!body.access_token) {
    throw new AccessDeniedError(`Meta gave no access token for Page ${pageId}`);
  }
  return { ...ctx, credentials: { ...ctx.credentials, accessToken: body.access_token } };
}

/** Minutes a zone is ahead of UTC at an instant. */
function offsetMinutes(ms: number, zone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(ms));
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0");
  const asUtc = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60_000);
}

/** The unix second a day starts at in a zone: Meta's `since` and `until`. */
export function dayStart(day: string, zone: string): number {
  const utc = Date.parse(`${day}T00:00:00Z`);
  let at = utc - offsetMinutes(utc, zone) * 60_000;
  // Across a DST change the offset at the guess can differ from the one at midnight.
  const again = utc - offsetMinutes(at, zone) * 60_000;
  if (again !== at) at = again;
  return Math.floor(at / 1000);
}

/** Meta's instants (`2026-03-03T08:00:00+0000`) in the ISO form JavaScript and Zod read. */
export function isoInstant(value: string): string {
  return new Date(value.replace(/([+-]\d\d)(\d\d)$/, "$1:$2")).toISOString();
}

/** The day an insights value is for: the day ending at its `end_time`, in the zone. */
export function dayEndingAt(endTime: string, zone: string): string {
  return dayIn(new Date(Date.parse(isoInstant(endTime)) - 1000).toISOString(), zone);
}

/** Every day from `from` to `to`, in spans of at most `size` days. */
export function spans(from: string, to: string, size: number): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [];
  for (let start = from; start <= to; start = addDays(start, size)) {
    const end = addDays(start, size - 1);
    out.push({ from: start, to: end < to ? end : to });
  }
  return out;
}

/** The longest message or caption kept: enough to recognize a post, not to store its text. */
const TEXT_MAX = 300;

/** A post as the warehouse stores it (wh.social_posts): never a story. */
export const postRow = z.object({
  id: z.string().min(1).max(200),
  text: z.string().nullable(),
  publishedAt: z.iso.datetime({ offset: true }),
  format: z.enum(["image", "video", "carousel", "reel", "link", "status"]),
});
export type PostRow = z.infer<typeof postRow>;

/** A message or caption, trimmed and cut short; null when empty. */
export function postText(value: string | undefined | null): string | null {
  const text = (value ?? "").trim();
  if (text === "") return null;
  return text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX - 1)}…` : text;
}
