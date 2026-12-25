// How the Connections page words a connection's state. Pure, so it's tested without a database.
import {
  connectionDown,
  SHOP_DOMAIN,
  type BrandConnection,
  type ConnectionDownReason,
  type MembershipRole,
  type StreamHealth,
  type SyncError,
} from "@backcast/db";
import type { BadgeTone } from "@backcast/ui";

/** Owners and admins add and change connections; members only look. Checked again on the server. */
export function canManageConnections(role: MembershipRole): boolean {
  return role === "owner" || role === "admin";
}

/**
 * Why the worker wouldn't sync this connection now, in words for the person; null when it would.
 * The same tests as the dispatcher: a platform the worker runs, loading data, and a working login
 * that isn't waiting out a failure.
 */
export function syncBlocked(
  c: Pick<BrandConnection, "provider" | "enabled" | "logins">,
  runs: ReadonlySet<string>,
): string | null {
  if (!runs.has(c.provider)) return "Backcast doesn't sync this platform itself.";
  if (!c.enabled) return "Turn on Load new data first.";
  if (c.logins.ok === 0) return "It needs a working login before it can sync.";
  if (c.logins.ready === 0) {
    return "Its logins are waiting to retry after a failure. It syncs when one is ready.";
  }
  return null;
}

const PROVIDERS: Record<string, string> = {
  shopify: "Shopify",
  "google-ads": "Google Ads",
  "meta-ads": "Meta Ads",
  "tiktok-ads": "TikTok Ads",
  tiktok: "TikTok",
  "microsoft-ads": "Microsoft Advertising",
  "linkedin-ads": "LinkedIn Ads",
  "linkedin-pages": "LinkedIn Pages",
  "amazon-ads": "Amazon Ads",
  "pinterest-ads": "Pinterest Ads",
  pinterest: "Pinterest",
  "snapchat-ads": "Snapchat Ads",
  "reddit-ads": "Reddit Ads",
  choozle: "Choozle",
  criteo: "Criteo",
  adroll: "AdRoll",
  mntn: "MNTN",
  ga4: "Google Analytics 4",
  gsc: "Google Search Console",
  klaviyo: "Klaviyo",
  hubspot: "HubSpot",
  impact: "Impact.com",
  mailchimp: "Mailchimp",
  callrail: "CallRail",
  recharge: "Recharge",
  skio: "Skio",
  semrush: "Semrush",
  okendo: "Okendo",
  omnisend: "Omnisend",
  attentive: "Attentive",
  "judge-me": "Judge.me",
  yotpo: "Yotpo",
  sheets: "Google Sheets",
  csv: "CSV",
  youtube: "YouTube",
  "facebook-pages": "Facebook Pages",
  instagram: "Instagram",
};

/** The platform's name for people, or its id if it's one we don't know. */
export function providerName(provider: string): string {
  return PROVIDERS[provider] ?? provider;
}

/** `campaign_performance_daily` as "Campaign performance daily". */
export function streamName(stream: string): string {
  const words = stream.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export interface StateWord {
  label: string;
  tone: BadgeTone;
}

const STREAM_STATES: Record<StreamHealth["status"], StateWord> = {
  ok: { label: "Up to date", tone: "success" },
  failing: { label: "Failing", tone: "danger" },
  reauth_required: { label: "Needs a login", tone: "warning" },
  quota_exhausted: { label: "Waiting for quota", tone: "warning" },
};

/**
 * One stream's state, in a word. A stream that has never finished a sync says so. On a connection
 * with no login at all (`noLogin`), a stream still marked from before ADR 0010 doesn't ask for one.
 */
export function streamState(s: StreamHealth, { noLogin = false } = {}): StateWord {
  if (s.status === "ok" && s.lastSuccessAt === null) {
    return { label: "Not synced yet", tone: "neutral" };
  }
  if (noLogin && s.status === "reauth_required") return { label: "Not syncing", tone: "neutral" };
  return STREAM_STATES[s.status];
}

/**
 * What a connection needs, most pressing first: what its state word, Health's filters and the MCP
 * `sync_status` tool read. `loaded`: it has data but no login at all, so it doesn't sync.
 */
export type ConnectionKind = "paused" | "login" | "failing" | "quota" | "new" | "loaded" | "ok";

/**
 * The most pressing thing about a connection that a person can act on. With no working login
 * nothing syncs (ADR 0010), whatever its streams last said. A connection with no login at all (the
 * demo's) never needs one: it holds data loaded another way, like `connectionDown`, which never
 * counts it as down.
 */
export function connectionKind(
  c: Pick<BrandConnection, "enabled" | "logins" | "streams">,
): ConnectionKind {
  if (!c.enabled) return "paused";
  const noLogin = c.logins.linked === 0;
  if (!noLogin && (c.logins.ok === 0 || c.streams.some((s) => s.status === "reauth_required"))) {
    return "login";
  }
  if (c.streams.some((s) => s.status === "failing")) return "failing";
  if (c.streams.some((s) => s.status === "quota_exhausted")) return "quota";
  if (c.streams.every((s) => s.lastSuccessAt === null)) return "new";
  return noLogin ? "loaded" : "ok";
}

const CONNECTION_STATES: Record<ConnectionKind, StateWord> = {
  paused: { label: "Paused", tone: "neutral" },
  login: { label: "Needs a login", tone: "warning" },
  failing: { label: "Failing", tone: "danger" },
  quota: { label: "Waiting for quota", tone: "warning" },
  new: { label: "Not synced yet", tone: "neutral" },
  // Not a fault: it holds what was loaded and doesn't sync.
  loaded: { label: "Loaded", tone: "neutral" },
  ok: { label: "Syncing", tone: "success" },
};

/** The connection's state, in a word: the most pressing thing a person can act on first. */
export function connectionState(
  c: Pick<BrandConnection, "enabled" | "logins" | "streams">,
): StateWord {
  return CONNECTION_STATES[connectionKind(c)];
}

/**
 * What a connection that has never synced is waiting for, in a sentence, while the worker would
 * sync it: the first sync is the worker's to start, so nobody needs to press Sync now. Null once
 * it has synced, or when something else stops it (`syncBlocked`, `loginNote` say what).
 */
export function firstSyncNote(
  c: Pick<BrandConnection, "provider" | "enabled" | "logins" | "streams">,
  runs: ReadonlySet<string>,
): string | null {
  if (connectionKind(c) !== "new" || syncBlocked(c, runs) !== null) return null;
  return "Its first sync starts on its own within a few minutes.";
}

/**
 * Why a connection without a working login can't sync, in a sentence; null when it has one. With
 * no login at all it isn't a fault, so the words say what stays rather than what's wrong, and
 * only claim data in reports when some was loaded and the connection is used in reports.
 */
export function loginNote(
  c: Pick<BrandConnection, "logins" | "streams" | "inReports">,
): string | null {
  if (c.logins.ok > 0) return null;
  if (c.logins.linked > 0) {
    return "Every login for this account needs signing in again, so it can't sync.";
  }
  const loaded = c.streams.some((s) => s.lastSuccessAt !== null);
  return loaded && c.inReports
    ? "No login is linked, so it doesn't sync. The data already loaded stays in reports."
    : "No login is linked, so it doesn't sync.";
}

/** How long before a pasted token expires its connections warn (ADR 0048). */
export const TOKEN_EXPIRY_WARNING_DAYS = 7;

/**
 * When a connection's pasted token expires, in a sentence, and whether that's within a week, so
 * someone makes a new one in time. For a platform whose tokens expire and can't be refreshed
 * (Recharge); null when its logins never expire, or none works.
 */
export function tokenExpiryNote(
  c: Pick<BrandConnection, "credentialsExpireAt" | "logins">,
  platform: string,
  now: Date,
  timeZone: string,
  locale?: string,
): { text: string; soon: boolean } | null {
  if (!c.credentialsExpireAt || c.logins.ok === 0) return null;
  const at = Date.parse(c.credentialsExpireAt);
  const day = new Intl.DateTimeFormat(locale, {
    timeZone,
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(at));
  if (at <= now.getTime()) {
    return {
      text: `Its ${platform} token expired on ${day}. Make a new one in ${platform} and add it as a login.`,
      soon: true,
    };
  }
  const soon = at - now.getTime() <= TOKEN_EXPIRY_WARNING_DAYS * 86_400_000;
  return {
    text: soon
      ? `Its ${platform} token expires on ${day}, within a week. Make a new one in ${platform} and add it as a login before then, or syncing stops.`
      : `Its ${platform} token expires on ${day}.`,
    soon,
  };
}

const SYNC_ERROR_WORDS: Record<SyncError, string> = {
  no_login: "No login could reach the account. Sign in to the platform again.",
  access_denied: "The login no longer has access to this account.",
  platform_unavailable: "The platform didn't answer after several tries. It's tried again later.",
  platform_refused: "The platform refused the request.",
  bad_data: "The platform sent data Backcast couldn't accept.",
  held: "A re-read returned far fewer rows than are stored, so it was held back for review.",
  config: "The connection's settings don't suit this platform.",
  no_time_zone: "The account's time zone isn't known yet.",
  warehouse: "The data arrived but couldn't be loaded for reports.",
  unknown: "Something went wrong in the sync.",
};

/**
 * Fixed words for a code on one platform's stream, where its usual cause is known: what's missing
 * is said, never shown as no data (Semrush's access, ADR 0022).
 */
const STREAM_ERROR_WORDS: Readonly<Record<string, string>> = {
  "semrush/position_tracking/platform_refused":
    "No Position Tracking campaign in the Semrush account tracks this domain, or Semrush refused to read one. Set one up in Semrush to report rankings; domain figures and backlinks keep syncing.",
  "semrush/domain_monthly/platform_refused":
    "Semrush refused the request: the key's plan may have no API access, or not include this market's database. Pick a market the plan includes under SEO settings.",
  "semrush/backlinks_monthly/platform_refused":
    "Semrush refused the request: the key's plan may have no API access to backlinks.",
};

/** A stored sync error, in a sentence. Fixed words only: platform text is never shown. */
export function syncErrorWords(
  code: SyncError,
  where?: { provider: string; stream: string },
): string {
  const own = where ? STREAM_ERROR_WORDS[`${where.provider}/${where.stream}/${code}`] : undefined;
  return own ?? SYNC_ERROR_WORDS[code];
}

export interface LastError {
  code: SyncError;
  /** ISO instant. */
  at: string;
  stream: string;
}

/** The newest error any of the connection's streams holds, or null when none failed last time. */
export function lastError(c: Pick<BrandConnection, "streams">): LastError | null {
  let newest: LastError | null = null;
  for (const s of c.streams) {
    if (s.lastError === null || s.lastErrorAt === null) continue;
    if (newest === null || Date.parse(s.lastErrorAt) > Date.parse(newest.at)) {
      newest = { code: s.lastError, at: s.lastErrorAt, stream: s.stream };
    }
  }
  return newest;
}

/**
 * When every stream last synced cleanly: the oldest stream's last clean sync, so it never claims
 * more than all of them. Null when it has no streams or one has never synced.
 */
export function lastSynced(c: Pick<BrandConnection, "streams">): string | null {
  let oldest: string | null = null;
  for (const s of c.streams) {
    if (s.lastSuccessAt === null) return null;
    if (oldest === null || Date.parse(s.lastSuccessAt) < Date.parse(oldest)) {
      oldest = s.lastSuccessAt;
    }
  }
  return oldest;
}

/**
 * The day every stream with a complete day is complete through: the oldest of them. Streams with
 * none (snapshots, or not yet synced) don't hold it back. Null when none has one.
 */
export function completeThrough(c: Pick<BrandConnection, "streams">): string | null {
  let oldest: string | null = null;
  for (const s of c.streams) {
    if (s.completeThrough !== null && (oldest === null || s.completeThrough < oldest)) {
      oldest = s.completeThrough;
    }
  }
  return oldest;
}

export const HEALTH_FILTERS = {
  all: "All",
  failing: "Failing",
  login: "Needs a login",
} as const;
export type HealthFilter = keyof typeof HEALTH_FILTERS;

/** A search parameter's value; a repeated one counts by its first. */
function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** The Health page's filter from its `show` parameter; anything else shows all. */
export function healthFilter(value: string | string[] | undefined): HealthFilter {
  const raw = firstParam(value);
  return raw === "failing" || raw === "login" ? raw : "all";
}

/** Whether a connection belongs under a Health filter. */
export function inHealthFilter(
  c: Pick<BrandConnection, "enabled" | "logins" | "streams">,
  filter: HealthFilter,
): boolean {
  return filter === "all" || connectionKind(c) === filter;
}

/** How many connections one Health page shows. A long list stays a page, not one endless render. */
export const HEALTH_PAGE_SIZE = 25;

/** The Health page's `page` parameter. Missing or unusable values start at the first page. */
export function healthPage(value: string | string[] | undefined): number {
  // Number("") is 0, so an empty value starts at the first page too.
  const n = Number(firstParam(value));
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

/**
 * A link to one Health page under `path` (the workspace's `/health`). It keeps the filter, and
 * leaves out `show=all` and `page=1`, so the first page of All is the bare path.
 */
export function healthHref(path: string, show: HealthFilter, page: number): string {
  const params = new URLSearchParams();
  if (show !== "all") params.set("show", show);
  if (page > 1) params.set("page", String(page));
  const q = params.toString();
  return q ? `${path}?${q}` : path;
}

/** One page of a list, clamped so a page past the end still shows the last page. */
export function pageSlice<T>(
  items: readonly T[],
  page: number,
  size: number = HEALTH_PAGE_SIZE,
): { page: number; pages: number; start: number; items: readonly T[] } {
  const pages = Math.max(1, Math.ceil(items.length / size));
  const current = Math.min(Math.max(page, 1), pages);
  const start = (current - 1) * size;
  return { page: current, pages, start, items: items.slice(start, start + size) };
}

/**
 * Shopify refuses non-expiring tokens from public apps at the start of this UTC day. The reconnect
 * note shows until then; after it, a refused sync already says the login needs signing in again.
 */
export const SHOPIFY_RECONNECT_UNTIL = Date.UTC(2027, 3, 1);

/** Whether the reconnect note is still due. */
export function shopifyReconnectOpen(now: Date): boolean {
  return now.getTime() < SHOPIFY_RECONNECT_UNTIL;
}

/** The sign-in page for this store, with the shop filled in when the account id is its domain. */
export function shopifyReconnectHref(base: string, externalAccountId: string): string {
  const shop = SHOP_DOMAIN.test(externalAccountId)
    ? `&shop=${encodeURIComponent(externalAccountId)}`
    : "";
  return `${base}/connections/new?provider=shopify${shop}`;
}

/** Connection alert emails go to owners and admins, the people who can fix a connection. */
export function getsConnectionAlerts(role: MembershipRole): boolean {
  return canManageConnections(role);
}

/** A connection that's down now, for the banner on the brand's pages. */
export interface DownConnection {
  id: string;
  provider: string;
  /** The account's name as the platform gave it: shown as text only. */
  name: string;
  reason: ConnectionDownReason;
}

/** What's wrong, after the connection's name, in words. */
export const DOWN_REASONS: Record<ConnectionDownReason, string> = {
  reauth: "needs someone to sign in again",
  failing: "keeps failing to sync",
};

/**
 * The brand's connections that are down now, by the same test the alert emails use
 * (`connectionDown` in @backcast/db), so the banner and the emails always agree.
 */
export function downConnections(cs: readonly BrandConnection[]): DownConnection[] {
  return cs.flatMap((c) => {
    const reason = connectionDown(c);
    return reason ? [{ id: c.id, provider: c.provider, name: c.name, reason }] : [];
  });
}

/**
 * An instant as a short date and time in the brand's zone, such as "Dec 1, 1:00 AM", with the
 * zone's short name when asked (pages that mix brands' zones).
 */
export function formatInstant(
  iso: string,
  timeZone: string,
  locale?: string,
  opts: { zone?: boolean } = {},
): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    ...(opts.zone ? { timeZoneName: "short" as const } : {}),
  }).format(new Date(iso));
}
