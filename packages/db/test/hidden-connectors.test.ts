// A workspace's hidden connectors: shown by default, hidden and shown again by its own members,
// counted beside its connections, and invisible to every other workspace.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  connectionCountsByProvider,
  connections,
  listHiddenConnectors,
  memberships,
  setConnectorHidden,
  users,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const user = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();

const connection = (workspaceId: string, brandId: string, provider: string) => ({
  workspaceId,
  id: randomUUID(),
  brandId,
  provider,
  externalAccountId: `acct-${randomUUID().slice(0, 8)}`,
  name: `${provider} account`,
  accountTimeZone: "America/New_York",
  accountCurrency: "USD",
});

describe.runIf(adminUrl)("hidden connectors", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_hidden_connectors");
    conn = connect(db.appUrl, { max: 4 });
    await conn.tenant.withUser(user, (tx) =>
      tx.insert(users).values({ id: user, email: "owner@example.com" }),
    );
    for (const [ws, slug, brand] of [
      [A, "alpha", brandA],
      [B, "bravo", brandB],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(memberships).values({ workspaceId: ws, userId: user, role: "owner" });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: "brand",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
      });
    }
    await conn.tenant.withWorkspace(A, (tx) =>
      tx.insert(connections).values([
        connection(A, brandA, "hubspot"),
        connection(A, brandA, "hubspot"),
        connection(A, brandA, "shopify"),
        {
          ...connection(A, brandA, "choozle"),
          removedAt: new Date(),
          enabled: false,
          inReports: false,
        },
      ]),
    );
    await conn.tenant.withWorkspace(B, (tx) =>
      tx.insert(connections).values(connection(B, brandB, "meta-ads")),
    );
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  const hidden = (ws: string) => conn.tenant.withWorkspace(ws, (tx) => listHiddenConnectors(tx));
  const set = (ws: string, provider: string, on: boolean) =>
    conn.tenant.withWorkspace(ws, (tx) => setConnectorHidden(tx, ws, provider, on, user));

  it("shows every connector until one is hidden, and shows it again", async () => {
    expect(await hidden(A)).toEqual([]);
    await set(A, "hubspot", true);
    await set(A, "hubspot", true); // twice changes nothing
    await set(A, "choozle", true);
    expect(await hidden(A)).toEqual(["choozle", "hubspot"]);
    await set(A, "choozle", false);
    await set(A, "choozle", false);
    expect(await hidden(A)).toEqual(["hubspot"]);
  });

  it("keeps one workspace's choices from every other", async () => {
    await set(A, "csv", true);
    expect(await hidden(B)).toEqual([]);
    // Showing in B doesn't touch A's row, even when asked for A's id.
    await conn.tenant.withWorkspace(B, (tx) => setConnectorHidden(tx, A, "csv", false, user));
    expect(await hidden(A)).toContain("csv");
    // Nor can B hide one for A: the row would be A's, which B's policy refuses.
    await expect(
      conn.tenant.withWorkspace(B, (tx) => setConnectorHidden(tx, A, "youtube", true, user)),
    ).rejects.toThrow();
    expect(await hidden(A)).not.toContain("youtube");
    await set(A, "csv", false);
  });

  it("refuses a provider that isn't an id", async () => {
    await expect(set(A, "Not An Id", true)).rejects.toThrow();
    await expect(set(A, "", true)).rejects.toThrow();
  });

  it("counts the workspace's own connections by provider, leaving out removed ones", async () => {
    expect(await conn.tenant.withWorkspace(A, (tx) => connectionCountsByProvider(tx))).toEqual({
      hubspot: 2,
      shopify: 1,
    });
    expect(await conn.tenant.withWorkspace(B, (tx) => connectionCountsByProvider(tx))).toEqual({
      "meta-ads": 1,
    });
  });

  it("goes with its workspace", async () => {
    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    try {
      await admin.query("delete from workspaces where id = $1", [A]);
      const { rows } = await admin.query(
        "select provider from hidden_connectors where workspace_id = $1",
        [A],
      );
      expect(rows).toEqual([]);
    } finally {
      await admin.end();
    }
  });
});
