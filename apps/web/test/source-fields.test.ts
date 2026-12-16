// Picking a source's own fields (ADR 0044): a source's catalog merged from its connections', a
// pick planned from it with its Backcast keys and family metrics, refused in words where it can't
// be offered, and what reads a pick, so one something reads is paused rather than removed. The
// catalog and every id, label and value here are invented.
import { randomUUID } from "node:crypto";
import type { FieldEntry, FieldFamily } from "@backcast/connectors-sdk";
import {
  brands,
  connect,
  connections,
  createField,
  createLookup,
  listFieldPicks,
  saveFieldPick,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadSourceFields, pickReaders } from "../lib/source-fields-data.ts";
import {
  cadenceText,
  catalogKey,
  everyAccountDefault,
  filterFields,
  mergeCatalogs,
  mismatch,
  pickStatusText,
  planPick,
} from "../lib/source-fields.ts";

const event: FieldFamily = {
  id: "event",
  label: "Events",
  cutOf: "events_daily",
  baseDimensions: ["eventName"],
  standardMetrics: [
    { id: "eventCount", type: "count", aggregation: "sum", key: "event_count" },
    { id: "eventValue", type: "amount", aggregation: "sum" },
  ],
  rankBy: "eventCount",
};
const connector = {
  fields: {
    families: [event],
    catalog: async () => [],
    check: async () => ({ ok: true as const }),
    read: async () => ({ rows: [] }),
  },
};

const entry = (over: Partial<FieldEntry> & Pick<FieldEntry, "id" | "kind">): FieldEntry => ({
  label: over.id,
  family: "event",
  origin: "metadata",
  ...over,
});
const FORM = entry({
  id: "customEvent:form_id",
  kind: "dimension",
  label: "Form ID",
  group: "Custom",
});
const PAGE = entry({ id: "pagePath", kind: "dimension", label: "Page path", group: "Page" });
const QUOTE = entry({
  id: "customEvent:quote_value",
  kind: "metric",
  label: "Quote value",
  group: "Custom",
  type: "amount",
  aggregation: "sum",
});
const catalog: FieldEntry[] = [
  FORM,
  PAGE,
  QUOTE,
  entry({
    id: "eventName",
    kind: "dimension",
    label: "Event name",
    standard: { key: "web.event_name" },
  }),
  entry({ id: "customUser:email", kind: "dimension", label: "Email", personal: true }),
  entry({ id: "bounceRate", kind: "metric", label: "Bounce rate", aggregation: "ratio" }),
  entry({
    id: "grossRevenue",
    kind: "metric",
    label: "Gross revenue",
    blocked: "This login can't read revenue.",
  }),
];

describe("a source's catalog", () => {
  it("keys each field by its source, as queries ask for it", () => {
    expect(catalogKey("ga4", FORM)).toBe("ga4.custom_event.form_id");
    expect(catalogKey("google-ads", entry({ id: "segments.device", kind: "dimension" }))).toBe(
      "google_ads.segments.device",
    );
    expect(catalogKey("ga4", QUOTE)).toBe("field.custom_event.quote_value@ga4");
  });

  it("merges connections' catalogs, grouped, with the reason a field can't be offered", () => {
    const merged = mergeCatalogs("ga4", [
      { connectionId: "one", entries: catalog },
      { connectionId: "two", entries: [FORM] },
    ]);
    expect(merged.map((f) => [f.group, f.label])).toEqual([
      ["Custom", "Form ID"],
      ["Custom", "Quote value"],
      ["Page", "Page path"],
      ["Other", "Bounce rate"],
      ["Other", "Email"],
      ["Other", "Event name"],
      ["Other", "Gross revenue"],
    ]);
    const by = Object.fromEntries(merged.map((f) => [f.id, f]));
    expect(by["customEvent:form_id"]).toMatchObject({
      key: "ga4.custom_event.form_id",
      problem: null,
      connections: ["one", "two"],
    });
    expect(by.eventName).toMatchObject({
      standard: true,
      key: "web.event_name",
      problem: "Already in Backcast.",
    });
    expect(by["customUser:email"]?.problem).toBe("Backcast doesn't store personal data.");
    expect(by.bounceRate?.problem).toMatch(/without its parts/);
    expect(by.grossRevenue?.problem).toBe("This login can't read revenue.");
  });
});

describe("planning a pick", () => {
  it("plans a dimension with its family's metrics by catalog key, and a metric alone", () => {
    const form = planPick(connector, "ga4", catalog, [FORM.id]);
    expect(form).toEqual({
      ok: true,
      pick: {
        pickKey: "customEvent:form_id",
        picked: [{ id: FORM.id, kind: "dimension", family: "event", label: "Form ID" }],
        fields: [
          {
            id: FORM.id,
            kind: "dimension",
            family: "event",
            label: "Form ID",
            key: "ga4.custom_event.form_id",
          },
        ],
        familyMetrics: { event_count: "eventCount" },
      },
    });
    const quote = planPick(connector, "ga4", catalog, [QUOTE.id]);
    expect(quote.ok && quote.pick.familyMetrics).toEqual({});
    expect(quote.ok && quote.pick.fields[0]?.key).toBe("field.custom_event.quote_value@ga4");
  });

  it("plans a combination of dimensions under one sorted key", () => {
    const both = planPick(connector, "ga4", catalog, [PAGE.id, FORM.id]);
    expect(both.ok && both.pick.pickKey).toBe("customEvent:form_id|pagePath");
  });

  it("refuses, in words, what can't be offered or landed together", () => {
    const reason = (ids: string[]) => {
      const p = planPick(connector, "ga4", catalog, ids);
      return p.ok ? null : p.reason;
    };
    expect(reason(["customUser:email"])).toBe("Email: Backcast doesn't store personal data.");
    expect(reason(["eventName"])).toBe("Event name: Already in Backcast.");
    expect(reason(["grossRevenue"])).toBe("Gross revenue: This login can't read revenue.");
    expect(reason(["gone"])).toBe("This account doesn't offer gone any more.");
    expect(reason([FORM.id, QUOTE.id])).toMatch(
      /can't be picked together: a metric is picked on its own/,
    );
    expect(planPick({}, "ga4", catalog, [FORM.id])).toEqual({
      ok: false,
      reason: "This source offers its standard fields only.",
    });
  });

  it("refuses a field that adds up differently on another account of the source", () => {
    expect(
      mismatch(
        { label: "Quote", type: "amount", aggregation: "sum" },
        { type: "amount", aggregation: "sum" },
        "Blog",
      ),
    ).toBeNull();
    expect(
      mismatch(
        { label: "Quote", type: "amount", aggregation: "sum" },
        { type: "count", aggregation: "sum" },
        "Blog",
      ),
    ).toMatch(/different kind of value on Blog/);
    expect(
      mismatch(
        { label: "Quote", type: "count", aggregation: "sum" },
        { type: "count", aggregation: "distinct" },
        "Blog",
      ),
    ).toMatch(/adds up differently on Blog/);
  });
});

describe("the picker and the cards", () => {
  const merged = mergeCatalogs("ga4", [
    { connectionId: "one", entries: catalog },
    { connectionId: "two", entries: [FORM] },
  ]);

  it("finds fields by every word of the search, in label, id or group", () => {
    expect(filterFields(merged, "form").map((f) => f.id)).toEqual([FORM.id]);
    expect(filterFields(merged, "CUSTOM value").map((f) => f.id)).toEqual([QUOTE.id]);
    expect(filterFields(merged, "  ")).toHaveLength(merged.length);
  });

  it("picks on every account by default only when several offer the field", () => {
    const by = Object.fromEntries(merged.map((f) => [f.id, f]));
    expect(everyAccountDefault(by[FORM.id] as (typeof merged)[number])).toBe(true);
    expect(everyAccountDefault(by[PAGE.id] as (typeof merged)[number])).toBe(false);
  });

  it("says what a pick's badge doesn't: its refresh, its backfill, or why it stopped", () => {
    expect(cadenceText(null)).toBeNull();
    expect(cadenceText(4)).toBe("updates every 4 hours");
    expect(cadenceText(24)).toBe("updates daily");
    const text = (
      status: "live" | "backfilling" | "paused" | "missing",
      cadenceHours: number | null = null,
    ) =>
      pickStatusText({ status, cadenceHours, missingSince: "Dec 3, 2026" }, "Google Analytics 4");
    expect(text("live")).toBe("Updates with every sync");
    expect(text("live", 6)).toBe("Updates every 6 hours");
    expect(text("backfilling", 12)).toBe("Backfilling the last year · updates every 12 hours");
    expect(text("paused")).toBe("Not landing. Its rows still answer.");
    expect(text("missing")).toBe(
      "Google Analytics 4 no longer has it (since Dec 3, 2026). Its rows still answer.",
    );
  });
});

describe.runIf(adminUrl)("what reads a pick", () => {
  const A = randomUUID();
  const B = randomUUID();
  const brand = randomUUID();
  const otherBrand = randomUUID();
  const site = randomUUID();
  const otherSite = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const field = (id: string, key: string, kind: "dimension" | "metric" = "dimension") => ({
    id,
    kind,
    family: "event",
    label: id,
    key,
    ...(kind === "metric" ? { type: "count" as const, aggregation: "sum" as const } : {}),
  });

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_source_fields");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, b, id] of [
      [A, brand, site],
      [B, otherBrand, otherSite],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx
          .insert(workspaces)
          .values({ id: ws, name: ws.slice(0, 8), slug: `w${ws.slice(0, 8)}` });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: b,
          name: "brand",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id,
          brandId: b,
          provider: "ga4",
          externalAccountId: id,
          name: "Site",
        });
        const save = (fields: ReturnType<typeof field>[]) =>
          saveFieldPick(tx, b, {
            connectionId: id,
            pickKey: fields
              .map((f) => f.id)
              .sort()
              .join("|"),
            fields,
            pickedBy: null,
          });
        await save([field("customEvent:form_id", "ga4.custom_event.form_id")]);
        await save([
          field("customEvent:form_id", "ga4.custom_event.form_id"),
          field("pagePath", "ga4.page_path"),
        ]);
        await save([field("customEvent:plan", "ga4.custom_event.plan")]);
        await save([field("customEvent:quotes", "field.custom_event.quotes@ga4", "metric")]);
      });
    }
    await c.tenant.withWorkspace(A, async (tx) => {
      await createField(tx, A, brand, {
        key: "form_kind",
        label: "Form kind",
        rules: [
          {
            when: [{ field: "ga4.custom_event.form_id", op: "is", value: "contact" }],
            then: { value: "Sales" },
          },
        ],
        fallback: null,
      });
      await createLookup(
        tx,
        A,
        brand,
        {
          key: "plan_name",
          label: "Plan name",
          source: "ga4",
          dimension: "ga4.custom_event.plan",
          fallback: { kind: "raw" },
        },
        [],
        null,
      );
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("names the fields and lookups reading a dimension, and nothing for a metric nobody reads", async () => {
    const said = await c.tenant.withWorkspace(A, async (tx) => {
      const picks = await listFieldPicks(tx, brand);
      const of = (key: string) => picks.find((p) => p.pickKey === key) as (typeof picks)[number];
      return {
        form: await pickReaders(tx, brand, of("customEvent:form_id"), picks),
        // The form's own pick still lands it, so the combination answers for the page only.
        combination: await pickReaders(tx, brand, of("customEvent:form_id|pagePath"), picks),
        plan: await pickReaders(tx, brand, of("customEvent:plan"), picks),
        quotes: await pickReaders(tx, brand, of("customEvent:quotes"), picks),
      };
    });
    expect(said).toEqual({
      // The combination lands the form too, so removing the form's own pick leaves it read.
      form: null,
      combination: null,
      plan: "the lookup “Plan name”",
      quotes: null,
    });
    const alone = await c.tenant.withWorkspace(A, async (tx) => {
      const picks = (await listFieldPicks(tx, brand)).filter(
        (p) => p.pickKey !== "customEvent:form_id|pagePath",
      );
      const form = picks.find((p) => p.pickKey === "customEvent:form_id") as (typeof picks)[number];
      return pickReaders(tx, brand, form, picks);
    });
    expect(alone).toBe("the field “Form kind”");
  });

  it("lists each source in reports with its picks, as the Fields page shows them", async () => {
    const cards = await c.tenant.withWorkspace(A, (tx) =>
      loadSourceFields(tx, brand, { formatDay: (d) => d.toISOString().slice(0, 10) }),
    );
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({
      provider: "ga4",
      name: "Google Analytics 4",
      connections: [{ id: site, name: "Site" }],
    });
    expect(cards[0]?.picks.map((p) => [p.label, p.kind, p.status, p.statusText])).toEqual([
      ["customEvent:form_id", "dimension", "backfilling", "Backfilling the last year"],
      ["customEvent:form_id × pagePath", "combination", "backfilling", "Backfilling the last year"],
      ["customEvent:plan", "dimension", "backfilling", "Backfilling the last year"],
      ["customEvent:quotes", "metric", "backfilling", "Backfilling the last year"],
    ]);
    // Another workspace's picks are its own.
    const theirs = await c.tenant.withWorkspace(B, (tx) =>
      loadSourceFields(tx, brand, { formatDay: String }),
    );
    expect(theirs).toEqual([]);
  });

  it("never reads another workspace's fields or lookups", async () => {
    const said = await c.tenant.withWorkspace(B, async (tx) => {
      const picks = await listFieldPicks(tx, otherBrand);
      const plan = picks.find((p) => p.pickKey === "customEvent:plan") as (typeof picks)[number];
      return pickReaders(tx, otherBrand, plan, picks);
    });
    expect(said).toBeNull();
  });
});
