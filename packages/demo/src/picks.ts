// Invented picked fields (ADR 0044) on the demo's GA4 and Google Ads connections, so the demo,
// screenshots and fixtures show "From your sources": GA4's form id on its event report, and Google
// Ads' ad network on its campaigns. Their rows are cut from the demo's own standard rows, so a
// pick's values add up to the standard totals, and land through the SDK's landing and the
// warehouse's picked destination, as a sync's do. Every id, label and value is invented.
import {
  landPickedRows,
  pickKey,
  readUnits,
  type FieldFamily,
  type FieldPick,
  type PickedRow,
} from "@backcast/connectors-sdk";
import type { FieldPickFields } from "@backcast/core";
import { listFieldPicks, markFieldPicksLive, saveFieldPick, type Connection } from "@backcast/db";
import { pickedDestination } from "@backcast/warehouse";
import type { GoogleCampaignRow } from "./generate.ts";
import type { EventRow } from "./ga4.ts";
import { money } from "./random.ts";

/** GA4's event family, as the GA4 connector declares it (packages/connectors/ga4). */
const GA4_EVENT: FieldFamily = {
  id: "event",
  label: "Events",
  cutOf: "sessions_by_channel_daily",
  baseDimensions: ["eventName", "sessionDefaultChannelGroup"],
  standardMetrics: [
    { id: "eventCount", type: "count", aggregation: "sum", key: "event_count" },
    { id: "keyEvents", type: "number", aggregation: "sum", key: "key_events" },
    { id: "eventValue", type: "amount", aggregation: "sum", key: "event_value" },
  ],
  rankBy: "eventCount",
};

/** Google Ads' campaign family's metrics the demo lands, as the connector declares them. */
const ADS_CAMPAIGN: FieldFamily = {
  id: "campaign",
  label: "Campaigns",
  cutOf: "campaign_performance_daily",
  baseDimensions: ["campaign.id"],
  standardMetrics: [
    { id: "metrics.impressions", type: "count", aggregation: "sum", key: "impressions" },
    { id: "metrics.clicks", type: "count", aggregation: "sum", key: "clicks" },
    { id: "metrics.cost_micros", type: "amount", aggregation: "sum", key: "spend" },
    { id: "metrics.conversions", type: "number", aggregation: "sum", key: "ad_conversions" },
  ],
  rankBy: "metrics.cost_micros",
};

const FORM_ID = "customEvent:form_id";
const QUOTE_VALUE = "customEvent:quote_value";
const NETWORK = "segments.ad_network_type";

/**
 * The demo's picks, each with its Backcast key: on GA4 a dimension (the form) and a metric (an
 * invented custom event's quote value, which lands with the form too); on Google Ads a dimension.
 */
export const DEMO_PICKS: Record<
  "ga4" | "google-ads",
  { family: FieldFamily; picks: readonly FieldPickFields[] }
> = {
  ga4: {
    family: GA4_EVENT,
    picks: [
      [
        {
          id: FORM_ID,
          kind: "dimension",
          family: "event",
          label: "Form ID",
          key: "ga4.custom_event.form_id",
        },
      ],
      [
        {
          id: QUOTE_VALUE,
          kind: "metric",
          family: "event",
          label: "Quote value",
          type: "amount",
          aggregation: "sum",
          key: "field.custom_event.quote_value@ga4",
        },
      ],
    ],
  },
  "google-ads": {
    family: ADS_CAMPAIGN,
    picks: [
      [
        {
          id: NETWORK,
          kind: "dimension",
          family: "campaign",
          label: "Ad network type",
          key: "google_ads.segments.ad_network_type",
        },
      ],
    ],
  },
};

/** What each sign-up asked a quote for, invented, in cents: the quote value's rows. */
const QUOTE_CENTS = 4_000;

/** Invented forms, and each one's share of the day's sign-ups. */
const FORMS: readonly [string, number][] = [
  ["newsletter_footer", 6],
  ["wholesale_inquiry", 1],
  ["contact_us", 3],
];

/** Google's networks, and each one's share of the day's ads. */
const NETWORKS: readonly [string, number][] = [
  ["SEARCH", 17],
  ["SEARCH_PARTNERS", 2],
  ["CONTENT", 1],
];

/** Splits a whole number by weights, the remainder to the first, so the parts add up exactly. */
function split(total: number, weights: readonly number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  const parts = weights.map((w) => Math.floor((total * w) / sum));
  parts[0] = (parts[0] ?? 0) + total - parts.reduce((a, b) => a + b, 0);
  return parts;
}

/**
 * The form pick's rows: each day's sign-ups split across the forms, and every other event (with
 * the purchases' value) under "(not set)", as GA4 reports events that send no form id.
 */
export function formRows(events: readonly EventRow[]): PickedRow[] {
  const pick = pickKey([FORM_ID]);
  const byDay = new Map<
    string,
    { other: number; key: number; signUps: number; cents: number; currency: string }
  >();
  for (const e of events) {
    const day = byDay.get(e.date) ?? {
      other: 0,
      key: 0,
      signUps: 0,
      cents: 0,
      currency: e.currency,
    };
    if (e.eventName === "sign_up") day.signUps += e.eventCount;
    else {
      day.other += e.eventCount;
      day.key += Number(e.keyEvents);
      day.cents += Math.round(Number(e.eventValue) * 100);
    }
    byDay.set(e.date, day);
  }
  const rows: PickedRow[] = [];
  for (const [date, d] of byDay) {
    const row = (value: string | null, metric: string, amount: string, currency?: string) =>
      rows.push({
        pick,
        date,
        period: "day",
        dims: { [FORM_ID]: value },
        metric,
        value: amount,
        ...(currency ? { currency } : {}),
      });
    split(
      d.signUps,
      FORMS.map(([, w]) => w),
    ).forEach((n, i) => {
      const form = FORMS[i]?.[0] as string;
      // Sign-ups are key events: each form's count is both. The quote value, a picked metric of
      // the event family, lands with the form too (ADR 0044, Decision 3).
      row(form, "eventCount", String(n));
      row(form, "keyEvents", String(n));
      if (n > 0) row(form, QUOTE_VALUE, money(n * QUOTE_CENTS), d.currency);
    });
    row(null, "eventCount", String(d.other));
    row(null, "keyEvents", String(d.key));
    row(null, "eventValue", money(d.cents), d.currency);
  }
  return rows;
}

/**
 * The quote value pick's rows: by its family's base dimensions (the event and the channel), as a
 * picked metric lands, each sign-up worth one invented quote.
 */
export function quoteRows(events: readonly EventRow[]): PickedRow[] {
  const pick = pickKey([QUOTE_VALUE]);
  return events
    .filter((e) => e.eventName === "sign_up" && e.eventCount > 0)
    .map((e) => ({
      pick,
      date: e.date,
      period: "day" as const,
      dims: { eventName: e.eventName, sessionDefaultChannelGroup: e.channelGroup },
      metric: QUOTE_VALUE,
      value: money(e.eventCount * QUOTE_CENTS),
      currency: e.currency,
    }));
}

/** The network pick's rows: each day's campaigns, added, split across Google's networks. */
export function networkRows(campaigns: readonly GoogleCampaignRow[]): PickedRow[] {
  const pick = pickKey([NETWORK]);
  const byDay = new Map<
    string,
    { impressions: number; clicks: number; cents: number; conversions: number; currency: string }
  >();
  for (const c of campaigns) {
    const day = byDay.get(c.date) ?? {
      impressions: 0,
      clicks: 0,
      cents: 0,
      conversions: 0,
      currency: c.currency,
    };
    day.impressions += c.impressions;
    day.clicks += c.clicks;
    day.cents += Math.round(Number(c.costMicros) / 10_000);
    day.conversions += Number(c.conversions);
    byDay.set(c.date, day);
  }
  const weights = NETWORKS.map(([, w]) => w);
  const rows: PickedRow[] = [];
  for (const [date, d] of byDay) {
    const parts = {
      "metrics.impressions": split(d.impressions, weights).map(String),
      "metrics.clicks": split(d.clicks, weights).map(String),
      "metrics.cost_micros": split(d.cents, weights).map(money),
      "metrics.conversions": split(Math.round(d.conversions), weights).map(String),
    };
    NETWORKS.forEach(([network], i) => {
      for (const [metric, values] of Object.entries(parts)) {
        rows.push({
          pick,
          date,
          period: "day",
          dims: { [NETWORK]: network },
          metric,
          value: values[i] as string,
          ...(metric === "metrics.cost_micros" ? { currency: d.currency } : {}),
        });
      }
    });
  }
  return rows;
}

/**
 * Saves the demo's picks (each once: a pick the team paused stays paused) and lands their rows
 * over the windows, through the SDK's landing and the warehouse's picked destination. Marked live,
 * since their whole year is there.
 */
export async function loadDemoPicks(
  db: Connection,
  opts: {
    workspaceId: string;
    brandId: string;
    runId: string;
    sourceTz: string;
    windows: readonly { from: string; to: string }[];
    connections: Record<keyof typeof DEMO_PICKS, string>;
    rows: Record<keyof typeof DEMO_PICKS, readonly PickedRow[]>;
  },
): Promise<number> {
  const dest = pickedDestination({
    db,
    workspaceId: opts.workspaceId,
    runId: opts.runId,
    sourceTz: opts.sourceTz,
    keepFrom: null,
  });
  let landed = 0;
  for (const provider of Object.keys(DEMO_PICKS) as (keyof typeof DEMO_PICKS)[]) {
    const { family } = DEMO_PICKS[provider];
    const connectionId = opts.connections[provider];
    const picks = demoFieldPicks(provider);
    const keys = picks.map((p) => p.key);
    await db.tenant.withWorkspace(opts.workspaceId, async (tx) => {
      const had = await listFieldPicks(tx, opts.brandId);
      for (const fields of DEMO_PICKS[provider].picks) {
        const key = pickKey(fields.map((f) => f.id));
        if (had.some((p) => p.connectionId === connectionId && p.pickKey === key)) continue;
        const saved = await saveFieldPick(
          tx,
          opts.brandId,
          {
            connectionId,
            pickKey: key,
            fields,
            // A metric's rows are its own: only a dimension lands its family's metrics.
            familyMetrics:
              fields[0]?.kind === "metric"
                ? {}
                : Object.fromEntries(
                    family.standardMetrics.flatMap((m) => (m.key ? [[m.key, m.id]] : [])),
                  ),
            pickedBy: null,
          },
          // Only the picked stream: the demo's standard streams stay as loaded.
          { resetStreams: () => ["picked_fields"] },
        );
        if (!saved) throw new Error(`the demo's ${provider} connection is missing`);
      }
    });
    const units = readUnits([family], picks);
    for (const window of opts.windows) {
      const inWindow = opts.rows[provider].filter(
        (r) => r.date >= window.from && r.date <= window.to,
      );
      const { rows } = landPickedRows(units, window, inWindow);
      await dest.replacePicked(connectionId, window, keys, rows);
      landed += rows.length;
    }
    await db.tenant.withWorkspace(opts.workspaceId, (tx) =>
      markFieldPicksLive(tx, connectionId, keys),
    );
  }
  return landed;
}

/** A provider's demo picks as the SDK reads them: each pick's key and fields, without Backcast's. */
export function demoFieldPicks(provider: keyof typeof DEMO_PICKS): FieldPick[] {
  return DEMO_PICKS[provider].picks.map((fields) => ({
    key: pickKey(fields.map((f) => f.id)),
    // The SDK's field leaves out what the platform didn't say; the stored one may hold it unset.
    fields: fields.map(({ key: _key, ...f }) => f as FieldPick["fields"][number]),
  }));
}
