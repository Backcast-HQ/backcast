// HubSpot's CRM metrics (ADR 0022) through the semantic layer: deals on the days they were
// created or closed, rates as ratios of sums, deals with no amount left out of the average, and
// tenant isolation for the new tables.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  crmContactDaily,
  crmDeals,
  emailCampaignDaily,
  syncState,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { queryMetrics, type MetricQuery } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();
const connA = randomUUID();
const connB = randomUUID();
const run = randomUUID();

const deal = (
  workspaceId: string,
  connectionId: string,
  dealId: string,
  created: string,
  close: { on: string; won: boolean } | null,
  amount: string | null,
) => ({
  workspaceId,
  connectionId,
  dealId,
  createdAt: new Date(`${created}T15:00:00Z`),
  reportDate: created,
  closedAt: close ? new Date(`${close.on}T15:00:00Z`) : null,
  closedReportDate: close?.on ?? null,
  reportTz: "America/New_York",
  pipelineId: "default",
  stageId: close ? (close.won ? "closedwon" : "closedlost") : "appointmentscheduled",
  isClosed: close !== null,
  isWon: close?.won ?? false,
  amount,
  currency: amount === null ? null : "USD",
  originalSource: "",
  runId: run,
});

describe.runIf(adminUrl)("CRM metrics", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const query = (workspaceId: string, brandId: string, q: Pick<MetricQuery, "metrics">) =>
    c.tenant.withWorkspace(workspaceId, (tx: ScopedTx) =>
      queryMetrics(tx, {
        brandId,
        from: "2026-03-02",
        to: "2026-03-08",
        granularity: "total",
        now: new Date("2026-03-20T12:00:00Z"),
        ...q,
      }),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_crm");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, brand, conn] of [
      [A, "alpha", brandA, connA],
      [B, "bravo", brandB, connB],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: slug,
          reportingTimeZone: "America/New_York",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: conn,
          brandId: brand,
          provider: "hubspot",
          externalAccountId: `400000${slug.length}`,
          name: slug,
        });
        for (const t of ["wh.crm_deals", "wh.crm_contact_daily", "wh.email_campaign_daily"]) {
          await tx.execute(
            sql`select ensure_month_partitions(${t}::regclass, '2026-02-01', '2026-03-31')`,
          );
        }
      });
    }
    await c.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(crmDeals).values([
        deal(A, connA, "1", "2026-03-02", { on: "2026-03-05", won: true }, "1000"),
        // Won with no amount: counted as won, left out of the average deal size.
        deal(A, connA, "2", "2026-03-03", { on: "2026-03-06", won: true }, null),
        deal(A, connA, "3", "2026-03-03", { on: "2026-03-06", won: false }, "50"),
        deal(A, connA, "4", "2026-03-04", null, "200"),
        deal(A, connA, "5", "2026-03-04", { on: "2026-03-07", won: false }, null),
        // Created before the period and won in it: a win of this period, not a deal created in it.
        deal(A, connA, "6", "2026-02-20", { on: "2026-03-03", won: true }, "500"),
      ]);
      await tx.insert(crmContactDaily).values([
        {
          workspaceId: A,
          connectionId: connA,
          date: "2026-03-02",
          lifecycleStage: "lead",
          originalSource: "",
          sourceTz: "America/New_York",
          contacts: 3,
          runId: run,
        },
        {
          workspaceId: A,
          connectionId: connA,
          date: "2026-03-03",
          lifecycleStage: "customer",
          originalSource: "",
          sourceTz: "America/New_York",
          contacts: 2,
          runId: run,
        },
      ]);
    });
    await c.tenant.withWorkspace(B, (tx) =>
      tx
        .insert(crmDeals)
        .values(deal(B, connB, "9", "2026-03-02", { on: "2026-03-05", won: true }, "99999")),
    );
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("counts deals on the days they were created and closed, and contacts per day", async () => {
    const [total] = (
      await query(A, brandA, {
        metrics: [
          "crm_contacts",
          "deals_created",
          "pipeline_created",
          "deals_won",
          "deals_lost",
          "deals_closed",
          "won_revenue",
        ],
      })
    ).rows;
    expect(total?.values).toEqual({
      crm_contacts: "5",
      deals_created: "5",
      pipeline_created: "1250",
      deals_won: "3",
      deals_lost: "2",
      deals_closed: "5",
      won_revenue: "1500",
    });
  });

  it("computes win rate and average deal size from sums, skipping deals with no amount", async () => {
    const [total] = (await query(A, brandA, { metrics: ["deal_win_rate", "average_deal_size"] }))
      .rows;
    // 3 won of 5 closed; 1500 over the 2 won deals with an amount.
    expect(total?.values).toEqual({ deal_win_rate: "60", average_deal_size: "750" });
  });

  it("keeps HubSpot marketing emails out of the shared email metrics", async () => {
    await c.tenant.withWorkspace(A, (tx) =>
      tx.insert(emailCampaignDaily).values({
        workspaceId: A,
        connectionId: connA,
        date: "2026-03-03",
        campaignId: "701",
        sendChannel: "hubspot_email",
        sourceTz: "America/New_York",
        currency: "USD",
        recipients: 1000,
        delivered: 990,
        bounced: 10,
        opens: 300,
        clicks: 40,
        unsubscribes: 3,
        conversionMetricId: null,
        conversions: null,
        conversionValue: null,
        runId: run,
      }),
    );
    const [total] = (
      await query(A, brandA, { metrics: ["delivered", "opens", "email_clicks", "open_rate"] })
    ).rows;
    // No rows the shared metrics read: no data, not HubSpot's counts mixed with another's.
    expect(total?.values).toEqual({
      delivered: null,
      opens: null,
      email_clicks: null,
      open_rate: null,
    });
  });

  it("holds deal metrics back for a lagging deals sync, and email metrics never for HubSpot's", async () => {
    await c.tenant.withWorkspace(A, (tx) =>
      tx.insert(syncState).values([
        {
          workspaceId: A,
          connectionId: connA,
          stream: "marketing_emails",
          completeThrough: "2026-03-03",
        },
        { workspaceId: A, connectionId: connA, stream: "deals", completeThrough: "2026-03-05" },
      ]),
    );
    try {
      const deals = await query(A, brandA, { metrics: ["deals_won"] });
      expect(deals.completeThrough).toBe("2026-03-05");
      // HubSpot's emails are no part of the shared email metrics, so their sync can't cut them.
      const email = await query(A, brandA, { metrics: ["delivered"] });
      expect(email.completeThrough).toBe("2026-03-08");
      expect(email.warnings).toEqual([]);
    } finally {
      await c.tenant.withWorkspace(A, (tx) => tx.delete(syncState));
    }
  });

  it("reads only the workspace's own deals", async () => {
    const [total] = (await query(B, brandB, { metrics: ["won_revenue", "deals_created"] })).rows;
    expect(total?.values).toEqual({ won_revenue: "99999", deals_created: "1" });
    await expect(query(B, brandA, { metrics: ["won_revenue"] })).rejects.toThrow();
  });
});
