// The competitors saved on a brand (ADR 0022, settled answer 6): saved on the brand and copied into
// each of its Semrush connections' config without the connection's own domain, resetting only the
// streams a caller says, never another workspace's brand; and a connection's tracked keyword count.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  connections,
  getSeoCompetitors,
  rankKeywords,
  setSeoCompetitors,
  syncState,
  trackedKeywords,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();
const semrushA = randomUUID();
const klaviyoA = randomUUID();
const semrushB = randomUUID();

describe.runIf(adminUrl)("SEO competitors", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const configOf = async (ws: string, id: string) =>
    (
      await c.tenant.withWorkspace(ws, (tx) =>
        tx.select({ config: connections.config }).from(connections).where(eq(connections.id, id)),
      )
    )[0]?.config;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_seo_competitors");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, brand] of [
      [A, "alpha", brandA],
      [B, "bravo", brandB],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: slug,
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
      });
    }
    await c.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(connections).values([
        {
          workspaceId: A,
          id: semrushA,
          brandId: brandA,
          provider: "semrush",
          externalAccountId: "example.com",
          name: "example.com",
          config: { domain: "example.com", market: "us", competitors: [] },
        },
        {
          workspaceId: A,
          id: klaviyoA,
          brandId: brandA,
          provider: "klaviyo",
          externalAccountId: "acct",
          name: "acct",
          config: { accountId: "acct" },
        },
      ]);
      await tx.insert(syncState).values([
        { workspaceId: A, connectionId: semrushA, stream: "domain_monthly", cursor: "x" },
        { workspaceId: A, connectionId: semrushA, stream: "position_tracking", cursor: "x" },
      ]);
      await tx.insert(rankKeywords).values(
        ["wool socks", "gift socks"].map((keyword) => ({
          workspaceId: A,
          connectionId: semrushA,
          trackingId: "1000001_20001",
          keyword,
        })),
      );
    });
    await c.tenant.withWorkspace(B, (tx) =>
      tx.insert(connections).values({
        workspaceId: B,
        id: semrushB,
        brandId: brandB,
        provider: "semrush",
        externalAccountId: "bravo.example",
        name: "bravo.example",
        config: { domain: "bravo.example", market: "us", competitors: [] },
      }),
    );
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("saves the list on the brand and copies it to each Semrush connection, without its own domain", async () => {
    const saved = await c.tenant.withWorkspace(A, (tx) =>
      setSeoCompetitors(tx, brandA, ["rival.example", "example.com", "rival.example"], {
        resetStreams: () => () => ["domain_monthly"],
      }),
    );
    expect(saved).toBe(true);
    expect(await c.tenant.withWorkspace(A, (tx) => getSeoCompetitors(tx, brandA))).toEqual([
      "rival.example",
      "example.com",
    ]);
    expect(await configOf(A, semrushA)).toEqual({
      domain: "example.com",
      market: "us",
      competitors: ["rival.example"],
    });
    // Another platform's connection is untouched.
    expect(await configOf(A, klaviyoA)).toEqual({ accountId: "acct" });
    // Only the streams the caller named start over.
    const states = await c.tenant.withWorkspace(A, (tx) =>
      tx.select({ stream: syncState.stream, cursor: syncState.cursor }).from(syncState),
    );
    expect(Object.fromEntries(states.map((s) => [s.stream, s.cursor]))).toEqual({
      domain_monthly: null,
      position_tracking: "x",
    });
  });

  it("refuses more than 10", async () => {
    const eleven = Array.from({ length: 11 }, (_, i) => `rival${i}.example`);
    await expect(
      c.tenant.withWorkspace(A, (tx) => setSeoCompetitors(tx, brandA, eleven)),
    ).rejects.toThrow(RangeError);
  });

  it("never reaches another workspace's brand or connections", async () => {
    expect(
      await c.tenant.withWorkspace(A, (tx) => setSeoCompetitors(tx, brandB, ["rival.example"])),
    ).toBe(false);
    expect(await c.tenant.withWorkspace(B, (tx) => getSeoCompetitors(tx, brandB))).toEqual([]);
    expect(await configOf(B, semrushB)).toMatchObject({ competitors: [] });
    expect(await c.tenant.withWorkspace(A, (tx) => getSeoCompetitors(tx, brandB))).toEqual([]);
  });

  it("counts the keywords a connection tracks, and none of another workspace's", async () => {
    expect(await c.tenant.withWorkspace(A, (tx) => trackedKeywords(tx, semrushA))).toEqual({
      keywords: 2,
      campaigns: 1,
    });
    expect(await c.tenant.withWorkspace(B, (tx) => trackedKeywords(tx, semrushA))).toEqual({
      keywords: 0,
      campaigns: 0,
    });
  });
});
