import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  emailCampaignDaily,
  emailCampaigns,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { asc } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkWhMappings, mappings, rawDestination } from "../src/index.ts";

const campaign = (over: object = {}) => ({
  date: "2026-03-01",
  campaignId: "c000000001",
  campaignName: "Demo newsletter",
  recipients: 1000,
  delivered: 990,
  bounced: 10,
  opens: 420,
  clicks: 55,
  unsubscribes: 3,
  conversions: 7,
  conversionValue: "512.4",
  currency: "USD",
  ...over,
});

describe("mailchimp mappings", () => {
  it("keeps one stream per provider and table", () => {
    expect(() => checkWhMappings(mappings.allMappings)).not.toThrow();
  });

  it("refuses a negative or fractional count, no id, or conversions known without a value", () => {
    const ok = (over: object) => mappings.mailchimpCampaignDaily.safeParse(campaign(over)).success;
    expect(ok({})).toBe(true);
    expect(ok({ conversions: null, conversionValue: null })).toBe(true);
    expect(ok({ opens: -1 })).toBe(false);
    expect(ok({ clicks: 1.5 })).toBe(false);
    expect(ok({ campaignId: "" })).toBe(false);
    expect(ok({ conversionValue: "-1" })).toBe(false);
    expect(ok({ conversions: null })).toBe(false);
    expect(ok({ conversionValue: null })).toBe(false);
  });
});

describe.runIf(adminUrl)("mailchimp mappings, loaded", () => {
  const ws = randomUUID();
  const conn = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const window = { from: "2026-03-01", to: "2026-03-02" };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_mailchimp_mappings");
    c = connect(db.appUrl, { max: 2 });
    const brand = randomUUID();
    await c.tenant.withWorkspace(ws, async (tx) => {
      await tx.insert(workspaces).values({ id: ws, name: "alpha", slug: "alpha" });
      await tx.insert(brands).values({
        workspaceId: ws,
        id: brand,
        name: "alpha",
        reportingTimeZone: "America/New_York",
        reportingCurrency: "USD",
      });
      await tx.insert(connections).values({
        workspaceId: ws,
        id: conn,
        brandId: brand,
        provider: "mailchimp",
        externalAccountId: "0a0a0a0a0a0a0a0a0a0a0a0a0",
        name: "alpha",
      });
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("loads campaigns as email campaigns, with orders where a store is connected", async () => {
    const rows = [
      campaign(),
      campaign({
        date: "2026-03-02",
        campaignId: "c000000002",
        campaignName: "Demo offer",
        conversions: null,
        conversionValue: null,
      }),
    ];
    await rawDestination({
      db: c,
      workspaceId: ws,
      runId: randomUUID(),
      streams: [{ name: "campaigns", key: ["campaignId"] }],
    }).replaceWindow(conn, "campaigns", window, rows as never);
    const load = mappings.windowLoaderFor("mailchimp", "campaigns");
    if (!load) throw new Error("campaigns");
    expect(
      await load({
        db: c,
        workspaceId: ws,
        connectionId: conn,
        stream: "campaigns",
        window,
        runId: randomUUID(),
        sourceTz: "America/New_York",
      }),
    ).toBe(2);

    const loaded = await c.tenant.withWorkspace(ws, (tx) =>
      tx.select().from(emailCampaignDaily).orderBy(asc(emailCampaignDaily.campaignId)),
    );
    expect(loaded[0]).toMatchObject({
      date: "2026-03-01",
      campaignId: "c000000001",
      sendChannel: "email",
      sourceTz: "America/New_York",
      currency: "USD",
      recipients: 1000,
      delivered: 990,
      bounced: 10,
      opens: 420,
      clicks: 55,
      unsubscribes: 3,
      conversionMetricId: mappings.MAILCHIMP_ORDERS,
      conversions: 7,
      conversionValue: "512.400000",
    });
    // No connected store: unknown, never 0 (ADR 0026).
    expect(loaded[1]).toMatchObject({
      campaignId: "c000000002",
      conversionMetricId: null,
      conversions: null,
      conversionValue: null,
    });
    const names = await c.tenant.withWorkspace(ws, (tx) =>
      tx
        .select({ id: emailCampaigns.campaignId, name: emailCampaigns.name })
        .from(emailCampaigns)
        .orderBy(asc(emailCampaigns.campaignId)),
    );
    expect(names).toEqual([
      { id: "c000000001", name: "Demo newsletter" },
      { id: "c000000002", name: "Demo offer" },
    ]);
    // Another workspace sees none of them.
    const other = randomUUID();
    expect(
      await c.tenant.withWorkspace(other, (tx) => tx.select().from(emailCampaignDaily)),
    ).toEqual([]);
    expect(await c.tenant.withWorkspace(other, (tx) => tx.select().from(emailCampaigns))).toEqual(
      [],
    );
  });
});
