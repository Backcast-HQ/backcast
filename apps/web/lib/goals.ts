// The goals screens' rules and wording (ADR 0011): who may change goals, how channels and dates
// read, and which efforts the URL asks for. Pure, so it's tested without a database.
import { EFFORT_CHANNELS, type EffortChannel, type MembershipRole } from "@backcast/db";
import { z } from "zod";

/** Owners and admins change engagements, efforts and targets; members can look. */
export function canManageGoals(role: MembershipRole): boolean {
  return role === "owner" || role === "admin";
}

/** The goals helpers' messages start lower case, to fit in a sentence; a form shows a sentence. */
export function sentence(message: string): string {
  const s = message.charAt(0).toUpperCase() + message.slice(1);
  return /[.!?]$/.test(s) ? s : `${s}.`;
}

export const CHANNEL_LABELS: Record<EffortChannel, string> = {
  paid_search: "Paid search",
  paid_social: "Paid social",
  email: "Email",
  sms: "SMS",
  push: "Push",
  organic_search: "Organic search",
  web: "Web",
  other: "Other",
};

const day = (d: string) => new Date(`${d}T00:00:00Z`);

/** An effort's or engagement's dates in words: "Mar 3 – 9, 2026", "From Mar 3, 2026", "No dates". */
export function formatSpan(startsOn: string | null, endsOn: string | null, locale?: string) {
  const fmt = new Intl.DateTimeFormat(locale, {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  if (startsOn && endsOn) return fmt.formatRange(day(startsOn), day(endsOn));
  if (startsOn) return `From ${fmt.format(day(startsOn))}`;
  if (endsOn) return `Until ${fmt.format(day(endsOn))}`;
  return "No dates";
}

/** Which engagement the list shows: unassigned efforts, every effort, or one engagement's. */
export type EffortScope = "unassigned" | "all" | { engagementId: string };

export interface EffortView {
  /** Null: the URL didn't say, so the page picks (unassigned when there are any). */
  scope: EffortScope | null;
  channel: EffortChannel | null;
  status: "active" | "archived";
  from: string | null;
  to: string | null;
}

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const isoDay = z.iso.date();

/** The view the URL asks for. Anything it doesn't recognise falls back to the default. */
export function parseEffortView(params: Record<string, string | string[] | undefined>): EffortView {
  const engagement = first(params.engagement);
  const channel = first(params.channel);
  const from = isoDay.safeParse(first(params.from));
  const to = isoDay.safeParse(first(params.to));
  let scope: EffortScope | null = null;
  if (engagement === "unassigned" || engagement === "all") scope = engagement;
  else if (z.uuid().safeParse(engagement).success) scope = { engagementId: engagement as string };
  return {
    scope,
    channel: EFFORT_CHANNELS.find((c) => c === channel) ?? null,
    status: first(params.status) === "archived" ? "archived" : "active",
    // A backwards range is read as the days between, whichever way round.
    ...(from.success && to.success && to.data < from.data
      ? { from: to.data, to: from.data }
      : { from: from.success ? from.data : null, to: to.success ? to.data : null }),
  };
}

/** The scope as the filter's select value. */
export function scopeValue(scope: EffortScope): string {
  return typeof scope === "string" ? scope : scope.engagementId;
}

/** "1 effort", "3 efforts". */
export function effortCount(n: number): string {
  return n === 1 ? "1 effort" : `${n} efforts`;
}

/** "1 campaign", "3 campaigns": an effort's links, in words. */
export function campaignCount(n: number): string {
  return n === 1 ? "1 campaign" : `${n} campaigns`;
}
