// Timeline flags on charts (ADR 0053), as the marker row shows them. Pure, so it's tested without a
// browser: which kinds show by default where, which period each flag falls in, how markers too close
// to tap apart join into one, and each flag in words. Names and note text are data, shown as text.
import type { FlagKind, QueryFlag } from "@backcast/core";

/** The toggles: kinds of flag a person shows or hides together. */
export const FLAG_GROUPS = ["notes", "changes", "creative", "posts", "efforts"] as const;
export type FlagGroup = (typeof FLAG_GROUPS)[number];

export const GROUP_OF: Record<FlagKind, FlagGroup> = {
  note: "notes",
  campaign_change: "changes",
  creative_launched: "creative",
  creative_stopped: "creative",
  creative_refresh: "creative",
  post_published: "posts",
  effort_started: "efforts",
  effort_ended: "efforts",
};

export const GROUP_WORDS: Record<FlagGroup, string> = {
  notes: "Notes",
  changes: "Campaign changes",
  creative: "Creative launches",
  posts: "Posts published",
  efforts: "Efforts",
};

/** One flag's kind in a word, beside its label in the day's list. */
export const KIND_WORDS: Record<FlagGroup, string> = {
  notes: "Note",
  changes: "Campaign change",
  creative: "Creative",
  posts: "Post",
  efforts: "Effort",
};

/**
 * Where a chart is, for its default toggles: the Overview, a view of ad metrics, the Posts tab, or
 * anything else (a report mixing sources).
 */
export type FlagPlace = "overview" | "ads" | "posts" | "other";

/**
 * Each place's defaults (ADR 0053, question 5): notes and campaign changes always; creative and
 * post flags in ad and Posts views, off on the Overview. Efforts go with creative.
 */
export function defaultGroups(place: FlagPlace): Record<FlagGroup, boolean> {
  const detail = place === "ads" || place === "posts";
  return {
    notes: true,
    changes: true,
    creative: detail,
    posts: detail,
    efforts: detail,
  };
}

/** The ad platforms and the organic post sources, by provider, for a chart's place. */
const AD_SOURCES = new Set([
  "google-ads",
  "meta-ads",
  "tiktok-ads",
  "linkedin-ads",
  "microsoft-ads",
  "pinterest-ads",
  "snapchat-ads",
  "reddit-ads",
  "amazon-ads",
  "criteo",
  "choozle",
  "adroll",
  "mntn",
]);
const POST_SOURCES = new Set([
  "facebook-pages",
  "instagram",
  "youtube",
  "linkedin-pages",
  "tiktok",
  "pinterest",
]);

/** A chart's place from its metrics' sources: every one an ad platform's, or every one a post source's. */
export function placeOf(metrics: readonly string[], overview: boolean): FlagPlace {
  if (overview) return "overview";
  const sources = metrics.map((m) => m.split("@")[1] ?? "");
  if (sources.length > 0 && sources.every((s) => AD_SOURCES.has(s))) return "ads";
  if (sources.length > 0 && sources.every((s) => POST_SOURCES.has(s))) return "posts";
  return "other";
}

/**
 * The flags in each period, by the period's index, of the groups shown. A note over a run of days
 * falls in the period its first day does, or the first period if it started before them.
 */
export function flagsByPeriod(
  periods: readonly { from: string; to: string }[],
  flags: readonly QueryFlag[],
  shown: Readonly<Record<FlagGroup, boolean>>,
): Map<number, QueryFlag[]> {
  const out = new Map<number, QueryFlag[]>();
  const first = periods[0];
  for (const f of flags) {
    if (!shown[GROUP_OF[f.kind]]) continue;
    let i = periods.findIndex((p) => f.date >= p.from && f.date <= p.to);
    if (i < 0 && first && f.date < first.from && (f.through ?? f.date) >= first.from) i = 0;
    if (i < 0) continue;
    out.set(i, [...(out.get(i) ?? []), f]);
  }
  return out;
}

/** One marker: the periods it covers, where it sits, and its flags. */
export interface Marker {
  first: number;
  last: number;
  x: number;
  flags: QueryFlag[];
}

/** The narrowest a marker is, in pixels: a tap target (WCAG 2.2's 24 by 24). */
export const MARKER_PX = 24;

/** How wide a marker is drawn (flag-row.tsx): its dot, and from two flags their count beside it. */
export const markerWidth = (flags: number): number =>
  flags < 2 ? MARKER_PX : Math.max(MARKER_PX, 16 + 7.5 * String(flags).length);

/**
 * The markers along the row: one per period with flags, and any that would overlap joined into
 * one, halfway along the periods it covers, so every marker can be tapped on a phone. Joining
 * moves a marker and can widen it, so what it's now too close to joins as well.
 */
export function markersAt(
  byPeriod: ReadonlyMap<number, QueryFlag[]>,
  xs: readonly number[],
): Marker[] {
  const out: Marker[] = [];
  const room = (a: Marker, b: Marker) =>
    (markerWidth(a.flags.length) + markerWidth(b.flags.length)) / 2;
  for (const i of [...byPeriod.keys()].sort((a, b) => a - b)) {
    const x = xs[i];
    if (x === undefined) continue;
    let next: Marker = { first: i, last: i, x, flags: [...(byPeriod.get(i) ?? [])] };
    for (let last = out.at(-1); last && next.x - last.x < room(last, next); last = out.at(-1)) {
      out.pop();
      next = {
        first: last.first,
        last: next.last,
        x: ((xs[last.first] ?? last.x) + x) / 2,
        flags: [...last.flags, ...next.flags],
      };
    }
    out.push(next);
  }
  return out;
}

/** What a flag's line in the day's list says, apart from its label. */
export function flagDetail(
  f: QueryFlag,
  sourceNames: Readonly<Record<string, string>>,
): { what: string; on: string | null; source: string | null; note: string | null } {
  const source = f.source ? (sourceNames[f.source] ?? f.source) : null;
  const on = f.object?.name ?? null;
  const notes: string[] = [];
  if (f.change) {
    const { old_value: was, new_value: is } = f.change;
    if (was !== null && is !== null && !(f.change.kind === "status" && is === "CREATED"))
      notes.push(`${was} → ${is}`);
    else if (is !== null && is !== "CREATED" && is !== "REMOVED") notes.push(`now ${is}`);
    if (f.change.precision === "on_or_before") notes.push("on or before this day");
  }
  if (f.ads && f.ads.length > 0) {
    notes.push(f.ads.map((a) => a.name ?? a.id).join(", "));
  }
  if (f.note) notes.push(f.note.shared ? "Shared" : "Internal");
  return { what: f.label, on, source, note: notes.length > 0 ? notes.join(" · ") : null };
}

/** A marker's count in words, for its button: "3 flags, Mar 12". */
export function markerWords(count: number, days: string): string {
  return `${count === 1 ? "1 flag" : `${count} flags`}, ${days}`;
}
