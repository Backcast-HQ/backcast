// Campaign changes (ADR 0053): the ad account's activity log (`/act_{id}/activities`), with the kind
// of change and when, and each campaign's and ad set's settings as read today, which Backcast
// compares day to day while the activity log can't be read. Never who made a change: `actor_id`
// and `actor_name` are never asked for.
import { addDays, dayIn, type DateWindow } from "@backcast/connectors-sdk";
import { z } from "zod";

export const CHANGE_KINDS = [
  "status",
  "budget",
  "bid",
  "targeting",
  "creative",
  "schedule",
  "name",
  "other",
] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];

/** change_events: one activity, keyed and restated by `eventId`. */
export const changeEventRow = z.object({
  date: z.iso.date(),
  changedAt: z.iso.datetime({ offset: true }),
  /** Meta gives an activity no id: its time, type and object make one. */
  eventId: z.string().min(1).max(300),
  level: z.enum(["account", "campaign", "ad_group", "ad"]),
  campaignId: z.string().min(1).nullable(),
  adGroupId: z.string().min(1).nullable(),
  adId: z.string().min(1).nullable(),
  changeKind: z.enum(CHANGE_KINDS),
  oldValue: z.string().max(500).nullable(),
  newValue: z.string().max(500).nullable(),
});
export type ChangeEventRow = z.infer<typeof changeEventRow>;

/** The activity fields read: never the actor. */
export const ACTIVITY_FIELDS = "event_time,event_type,object_id,object_type,extra_data";

/** Unix seconds at the start of a day in an IANA zone. */
export function dayStartSeconds(day: string, zone: string): number {
  const noon = Date.parse(`${day}T12:00:00Z`);
  // The zone's offset at noon that day: the day starts that much before UTC midnight.
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    })
      .formatToParts(new Date(noon))
      .map((p) => [p.type, p.value]),
  );
  const seen = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
  );
  return Math.round((Date.parse(`${day}T00:00:00Z`) - (seen - noon)) / 1000);
}

/** The activities edge's parameters for a window of the account's days. */
export function activityParams(window: DateWindow, zone: string): Record<string, string> {
  return {
    fields: ACTIVITY_FIELDS,
    since: String(dayStartSeconds(window.from, zone)),
    until: String(dayStartSeconds(addDays(window.to, 1), zone) - 1),
    limit: "500",
  };
}

const activity = z.object({
  event_time: z.string(),
  event_type: z.string(),
  object_id: z.union([z.string(), z.number()]).optional(),
  object_type: z.string().optional(),
  extra_data: z.string().optional(),
});

const KINDS: readonly [RegExp, ChangeKind][] = [
  [/run_status|_status$|^(pause|resume|archive|delete|unarchive)_/, "status"],
  [/budget|spend_cap|spend_limit/, "budget"],
  [/bid/, "bid"],
  [/target/, "targeting"],
  [/creative/, "creative"],
  [/duration|schedule|start_time|end_time|stop_time/, "schedule"],
  [/name/, "name"],
];

function levelOf(objectType: string | undefined, eventType: string): ChangeEventRow["level"] {
  switch ((objectType ?? "").toUpperCase()) {
    case "AD_SET":
    case "ADSET":
      return "ad_group";
    case "AD":
      return "ad";
    case "CAMPAIGN_GROUP":
      return "campaign";
    case "ACCOUNT":
    case "AD_ACCOUNT":
      return "account";
  }
  if (/ad_set|adset/.test(eventType)) return "ad_group";
  if (/campaign/.test(eventType)) return "campaign";
  if (/(^|_)ads?(_|$)/.test(eventType)) return "ad";
  return "account";
}

/** A primitive old or new value from `extra_data`, as text; anything else isn't kept. */
function primitive(value: unknown): string | null {
  if (typeof value === "string") return value.slice(0, 500) || null;
  if (typeof value === "number" && Number.isSafeInteger(value)) return String(value);
  return null;
}

/**
 * One activity as a change row, dated the day it happened in the account's zone. A campaign, ad
 * set or ad made is a status change to `CREATED`. `extra_data`'s old and new values are kept only
 * when they're plain text or whole numbers; audiences never are.
 */
export function toActivityRow(
  item: unknown,
  zone: string,
):
  | (Omit<ChangeEventRow, "eventId"> & {
      key: string;
    })
  | null {
  const parsed = activity.safeParse(item);
  if (!parsed.success) return null;
  const a = parsed.data;
  const at = new Date(a.event_time.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  if (Number.isNaN(at.getTime())) return null;
  const changedAt = at.toISOString();
  const type = a.event_type.toLowerCase();
  const level = levelOf(a.object_type, type);
  const objectId = a.object_id === undefined ? null : String(a.object_id);
  let kind: ChangeKind = KINDS.find(([re]) => re.test(type))?.[1] ?? "other";
  let oldValue: string | null = null;
  let newValue: string | null = null;
  if (/^create_/.test(type) && level !== "account") {
    kind = "status";
    newValue = "CREATED";
  } else if (kind !== "targeting" && a.extra_data) {
    try {
      const extra = JSON.parse(a.extra_data) as { old_value?: unknown; new_value?: unknown };
      oldValue = primitive(extra.old_value);
      newValue = primitive(extra.new_value);
    } catch {
      // Not JSON: no values.
    }
  }
  return {
    key: `${changedAt}|${type}|${objectId ?? ""}`,
    date: dayIn(changedAt, zone),
    changedAt,
    level,
    campaignId: level === "campaign" ? objectId : null,
    adGroupId: level === "ad_group" ? objectId : null,
    adId: level === "ad" ? objectId : null,
    changeKind: kind,
    oldValue,
    newValue,
  };
}

/** Activities as rows, each with an id of its own: two alike in one second are numbered. */
export function toChangeEventRows(items: readonly unknown[], zone: string): ChangeEventRow[] {
  const seen = new Map<string, number>();
  const rows: ChangeEventRow[] = [];
  for (const item of items) {
    const row = toActivityRow(item, zone);
    if (!row) continue;
    const { key, ...rest } = row;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    rows.push({ ...rest, eventId: (n > 1 ? `${key}|${n}` : key).slice(0, 300) });
  }
  return rows;
}

/** settings_snapshot: a campaign's or ad set's settings as read today, keyed [level, objectId]. */
export const settingsRow = z.object({
  date: z.iso.date(),
  level: z.enum(["campaign", "ad_group"]),
  objectId: z.string().min(1),
  campaignId: z.string().min(1),
  status: z.string().min(1).max(100).nullable(),
  dailyBudget: z
    .string()
    .regex(/^\d+(\.\d+)?$/)
    .nullable(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .nullable(),
  bidStrategy: z.string().min(1).max(100).nullable(),
});
export type SettingsRow = z.infer<typeof settingsRow>;

/**
 * Currencies Meta keeps budgets of in whole units, not hundredths (its currency offset of 1); every
 * other is in hundredths.
 */
const WHOLE_UNIT_CURRENCIES = new Set([
  "CLP",
  "COP",
  "CRC",
  "HUF",
  "ISK",
  "IDR",
  "JPY",
  "KRW",
  "PYG",
  "TWD",
  "VND",
]);

/** A Meta budget (a whole number in the currency's smallest unit) as an exact decimal amount. */
export function budgetAmount(value: unknown, currency: string): string | null {
  const text = typeof value === "number" ? String(value) : value;
  if (typeof text !== "string" || !/^\d+$/.test(text) || /^0+$/.test(text)) return null;
  if (WHOLE_UNIT_CURRENCIES.has(currency)) return text.replace(/^0+(?=\d)/, "");
  const padded = text.padStart(3, "0");
  const whole = padded.slice(0, -2).replace(/^0+(?=\d)/, "");
  const cents = padded.slice(-2).replace(/0+$/, "");
  return cents ? `${whole}.${cents}` : whole;
}

const settings = z.object({
  id: z.string().min(1),
  campaign_id: z.string().optional(),
  status: z.string().optional(),
  daily_budget: z.union([z.string(), z.number()]).optional(),
  bid_strategy: z.string().optional(),
});

/** A campaign or ad set from its edge as today's settings row; null for one Meta answered oddly. */
export function toSettingsRow(
  item: unknown,
  level: SettingsRow["level"],
  day: string,
  currency: string,
): SettingsRow | null {
  const parsed = settings.safeParse(item);
  if (!parsed.success) return null;
  const s = parsed.data;
  const campaignId = level === "campaign" ? s.id : s.campaign_id;
  if (!campaignId) return null;
  const dailyBudget = budgetAmount(s.daily_budget, currency);
  return {
    date: day,
    level,
    objectId: s.id,
    campaignId,
    status: s.status || null,
    dailyBudget,
    currency: dailyBudget === null ? null : currency,
    bidStrategy: s.bid_strategy || null,
  };
}
