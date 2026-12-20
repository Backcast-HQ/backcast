// Campaign changes from the account's change log (ADR 0053): Google's `change_event` resource, the
// last 30 days, with what changed and its old and new values. Each change becomes one row per kind
// of change it made (a campaign paused and renamed in one edit is a status and a name row). Never
// who made it: `change_event.user_email` is never asked for. Audiences and keywords are only
// "targeting changed": their old and new values aren't kept.
import { addDays, dayIn, microsToDecimal, type DateWindow } from "@backcast/connectors-sdk";
import { z } from "zod";
import { readField } from "./gaql.ts";

/** What a change changed, as wh.ad_change_events keeps it. */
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

/** change_events: one row per change and kind, keyed and restated by `eventId`. */
export const changeEventRow = z.object({
  date: z.iso.date(),
  /** When the change was made, as an ISO instant. */
  changedAt: z.iso.datetime({ offset: true }),
  /** The change event's resource name, and the kind: `customers/1/changeEvents/…#status`. */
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

/** The fields read. `change_event.user_email` is left out on purpose: no report needs who. */
export const CHANGE_EVENT_FIELDS = [
  "change_event.resource_name",
  "change_event.change_date_time",
  "change_event.change_resource_type",
  "change_event.change_resource_name",
  "change_event.resource_change_operation",
  "change_event.changed_fields",
  "change_event.old_resource",
  "change_event.new_resource",
  "change_event.campaign",
  "change_event.ad_group",
] as const;

/** Google answers at most this many change events a query (its documented limit). */
export const CHANGE_EVENT_LIMIT = 10_000;

/**
 * The query for a window of the account's days. Google requires a change_date_time range within
 * the last 30 days and a LIMIT; the window's last day is read to its end.
 */
export function changeEventQuery(window: DateWindow): string {
  return [
    `SELECT ${CHANGE_EVENT_FIELDS.join(", ")}`,
    "FROM change_event",
    `WHERE change_event.change_date_time >= '${window.from} 00:00:00'`,
    `AND change_event.change_date_time < '${addDays(window.to, 1)} 00:00:00'`,
    "ORDER BY change_event.change_date_time",
    `LIMIT ${CHANGE_EVENT_LIMIT}`,
  ].join(" ");
}

/**
 * A wall-clock time in an IANA zone ("2026-03-10 15:04:05.123456", as Google gives
 * change_date_time in the account's zone) as an ISO instant.
 */
export function instantIn(local: string, zone: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(\.\d+)?$/.exec(local.trim());
  if (!m) throw new Error(`not a date and time: ${local}`);
  const [, y, mo, d, h, mi, s, frac] = m;
  const millis = Math.floor(Number(`0${frac ?? ""}`) * 1000);
  const wall = Date.UTC(
    Number(y),
    Number(mo) - 1,
    Number(d),
    Number(h),
    Number(mi),
    Number(s),
    millis,
  );
  // The zone's offset at a moment, read back through Intl; twice, for a guess across a DST change.
  const offset = (at: number) => {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", {
        timeZone: zone,
        hourCycle: "h23",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
        .formatToParts(new Date(at))
        .map((p) => [p.type, p.value]),
    );
    const seen = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      Number(parts.second),
    );
    return seen - Math.floor(at / 1000) * 1000;
  };
  let at = wall - offset(wall);
  at = wall - offset(at);
  return new Date(at).toISOString();
}

/** The last part of a resource name's id: `customers/1/adGroupAds/22~33` → `33`. */
const lastId = (name: unknown): string | null => {
  if (typeof name !== "string" || name === "") return null;
  const tail = name.split("/").at(-1) ?? "";
  return tail.split("~").at(-1) || null;
};

/** `changedFields` as Google sends a FieldMask: "status,name", maybe with a resource prefix. */
function fieldsOf(mask: unknown): string[] {
  const text =
    typeof mask === "string"
      ? mask
      : Array.isArray((mask as { paths?: unknown })?.paths)
        ? (
            (mask as { paths: unknown[] }).paths.filter((p) => typeof p === "string") as string[]
          ).join(",")
        : "";
  return text
    .split(",")
    .map((f) => f.trim())
    .filter((f) => f !== "")
    .map((f) => f.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase());
}

const BID_FIELD =
  /(^|\.)(bidding_strategy|bidding_strategy_type|cpc_bid_micros|cpm_bid_micros|cpv_bid_micros|target_cpa|target_cpa_micros|target_roas|target_spend|maximize_conversions|maximize_conversion_value|manual_cpc|manual_cpm|manual_cpv|target_impression_share|percent_cpc_bid_micros|effective_target_cpa_micros|effective_target_roas)(\.|$)/;
const SCHEDULE_FIELD = /(^|\.)(start_date|end_date|start_date_time|end_date_time)(\.|$)/;

/** The kind of change a changed field is, on a resource type. */
function kindOf(resourceType: string, field: string): ChangeKind {
  if (resourceType === "CAMPAIGN_BUDGET") return field.includes("amount") ? "budget" : "other";
  if (/(^|\.)status$/.test(field)) return "status";
  if (/(^|\.)name$/.test(field)) return "name";
  if (/(^|\.)campaign_budget$/.test(field)) return "budget";
  if (BID_FIELD.test(field)) return "bid";
  if (SCHEDULE_FIELD.test(field)) return "schedule";
  if (/CRITERION|BID_MODIFIER/.test(resourceType)) return "targeting";
  if (/AD|ASSET/.test(resourceType) && resourceType !== "AD_GROUP") return "creative";
  return "other";
}

/** The level a resource type's change is on. */
function levelOf(resourceType: string): ChangeEventRow["level"] {
  switch (resourceType) {
    case "CAMPAIGN":
    case "CAMPAIGN_BUDGET":
    case "CAMPAIGN_CRITERION":
    case "CAMPAIGN_ASSET":
    case "CAMPAIGN_ASSET_SET":
    case "CAMPAIGN_FEED":
      return "campaign";
    case "AD_GROUP":
    case "AD_GROUP_CRITERION":
    case "AD_GROUP_BID_MODIFIER":
    case "AD_GROUP_ASSET":
    case "AD_GROUP_FEED":
      return "ad_group";
    case "AD_GROUP_AD":
    case "AD":
      return "ad";
    default:
      return "account";
  }
}

/** The changed resource's own object inside old_resource or new_resource. */
function resourceOf(changed: unknown): Record<string, unknown> | null {
  if (!changed || typeof changed !== "object") return null;
  const values = Object.values(changed as Record<string, unknown>).filter(
    (v): v is Record<string, unknown> => v !== null && typeof v === "object",
  );
  return values[0] ?? null;
}

/** A value as old_value and new_value keep it: a status or strategy as named, micros as an amount. */
function valueOf(resource: Record<string, unknown> | null, kind: ChangeKind): string | null {
  if (!resource) return null;
  const pick = (key: string) => resource[key];
  const micros = (key: string) => {
    const v = pick(key);
    return typeof v === "string" && /^\d+$/.test(v) ? microsToDecimal(v) : null;
  };
  const named = (key: string) => {
    const v = pick(key);
    return typeof v === "string" && v !== "" ? v.slice(0, 500) : null;
  };
  switch (kind) {
    case "status":
      return named("status");
    case "name":
      return named("name");
    case "budget":
      return micros("amountMicros");
    case "bid":
      return micros("cpcBidMicros") ?? named("biddingStrategyType");
    default:
      return null;
  }
}

/**
 * One change event as its rows: a row per kind of change it made, dated the day it was made in the
 * account's zone. A new campaign, ad group or ad is a status change to `CREATED`, a removed one to
 * `REMOVED`. A change to an audience or keyword is only "targeting".
 */
export function toChangeEventRows(result: unknown, zone: string): ChangeEventRow[] {
  const resourceName = readField(result, "change_event.resource_name");
  const at = readField(result, "change_event.change_date_time");
  if (typeof resourceName !== "string" || typeof at !== "string") return [];
  const resourceType = String(readField(result, "change_event.change_resource_type") ?? "");
  const operation = String(readField(result, "change_event.resource_change_operation") ?? "");
  const changedAt = instantIn(at, zone);
  const level = levelOf(resourceType);
  const changedName = readField(result, "change_event.change_resource_name");
  const base = {
    date: dayIn(changedAt, zone),
    changedAt,
    level,
    campaignId: lastId(readField(result, "change_event.campaign")),
    adGroupId: lastId(readField(result, "change_event.ad_group")),
    adId: level === "ad" ? lastId(changedName) : null,
  };
  const was = resourceOf(readField(result, "change_event.old_resource"));
  const is = resourceOf(readField(result, "change_event.new_resource"));
  const row = (kind: ChangeKind, oldValue: string | null, newValue: string | null) => ({
    ...base,
    eventId: `${resourceName}#${kind}`.slice(0, 300),
    changeKind: kind,
    oldValue,
    newValue,
  });
  const created = operation === "CREATE";
  if ((created || operation === "REMOVE") && ["campaign", "ad_group", "ad"].includes(level)) {
    if (/CRITERION|BID_MODIFIER/.test(resourceType)) return [row("targeting", null, null)];
    if (/ASSET|FEED/.test(resourceType)) return [row("creative", null, null)];
    return [
      row("status", created ? null : valueOf(was, "status"), created ? "CREATED" : "REMOVED"),
    ];
  }
  const kinds = [
    ...new Set(
      fieldsOf(readField(result, "change_event.changed_fields")).map((f) =>
        kindOf(resourceType, f),
      ),
    ),
  ];
  if (kinds.length === 0) kinds.push(kindOf(resourceType, ""));
  // A change that also touched fields of no kind we name says "other" only when it's all it did.
  const named = kinds.length > 1 ? kinds.filter((k) => k !== "other") : kinds;
  return named.map((kind) => row(kind, valueOf(was, kind), valueOf(is, kind)));
}

/** A change log the connection can't read: the permissions it lacks, kept in the cursor. */
export interface ChangeLogCursor {
  denied: string[];
}

/** Whether the stream's cursor says the change log couldn't be read, and why (ADR 0053). */
export function changeLogAccess(
  cursor: string | null,
): { ok: true } | { ok: false; denied: string[] } {
  if (!cursor) return { ok: true };
  try {
    const parsed = z.object({ denied: z.array(z.string()) }).safeParse(JSON.parse(cursor));
    return parsed.success && parsed.data.denied.length > 0
      ? { ok: false, denied: parsed.data.denied }
      : { ok: true };
  } catch {
    return { ok: true };
  }
}
