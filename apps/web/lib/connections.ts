// How the Connections page words a connection's state. Pure, so it's tested without a database.
import type { ClientConnection, MembershipRole, StreamHealth } from "@backcast/db";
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
  c: Pick<ClientConnection, "provider" | "enabled" | "logins">,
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
  ga4: "Google Analytics 4",
  gsc: "Google Search Console",
  klaviyo: "Klaviyo",
  sheets: "Google Sheets",
  csv: "CSV",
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

/** One stream's state, in a word. A stream that has never finished a sync says so. */
export function streamState(s: StreamHealth): StateWord {
  if (s.status === "ok" && s.lastSuccessAt === null) {
    return { label: "Not synced yet", tone: "neutral" };
  }
  return STREAM_STATES[s.status];
}

/**
 * The connection's state, in a word: the most pressing thing a person can act on first. With no
 * working login nothing syncs (ADR 0010), whatever its streams last said.
 */
export function connectionState(
  c: Pick<ClientConnection, "enabled" | "logins" | "streams">,
): StateWord {
  if (!c.enabled) return { label: "Paused", tone: "neutral" };
  if (c.logins.ok === 0 || c.streams.some((s) => s.status === "reauth_required")) {
    return { label: "Needs a login", tone: "warning" };
  }
  if (c.streams.some((s) => s.status === "failing")) return { label: "Failing", tone: "danger" };
  if (c.streams.some((s) => s.status === "quota_exhausted")) {
    return { label: "Waiting for quota", tone: "warning" };
  }
  if (c.streams.every((s) => s.lastSuccessAt === null)) {
    return { label: "Not synced yet", tone: "neutral" };
  }
  return { label: "Syncing", tone: "success" };
}

/** An instant as a short date and time in the client's zone, such as "Dec 1, 1:00 AM". */
export function formatInstant(iso: string, timeZone: string, locale?: string): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}
