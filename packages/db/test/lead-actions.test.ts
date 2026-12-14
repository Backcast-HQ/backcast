// A brand's Google Ads lead actions (ADR 0032): replaced as a set, only on the brand's own Google
// Ads accounts, gone with their connection, and never seen or written from another workspace.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brandLeadActions,
  brands,
  connect,
  connections,
  getLeadActions,
  postgresError,
  setLeadActions,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const ids = {
  brand: randomUUID(),
  sibling: randomUUID(),
  archived: randomUUID(),
  brandB: randomUUID(),
  google: randomUUID(),
  meta: randomUUID(),
  ga4: randomUUID(),
  siblingGoogle: randomUUID(),
  googleB: randomUUID(),
};

const link = (workspaceId: string, brandId: string, id: string, provider: string) => ({
  workspaceId,
  id,
  brandId,
  provider,
  externalAccountId: `acct-${id.slice(0, 8)}`,
  name: `${provider} account`,
});

describe.runIf(adminUrl)("lead actions", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_lead_actions");
    conn = connect(db.appUrl, { max: 4 });
    for (const [ws, slug, brandIds] of [
      [A, "alpha", [ids.brand, ids.sibling, ids.archived]],
      [B, "bravo", [ids.brandB]],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        for (const id of brandIds) {
          await tx.insert(brands).values({
            workspaceId: ws,
            id,
            name: "b",
            reportingTimeZone: "UTC",
            reportingCurrency: "USD",
            archivedAt: id === ids.archived ? new Date() : null,
          });
        }
      });
    }
    await conn.tenant.withWorkspace(A, (tx) =>
      tx
        .insert(connections)
        .values([
          link(A, ids.brand, ids.google, "google-ads"),
          link(A, ids.brand, ids.meta, "meta-ads"),
          link(A, ids.brand, ids.ga4, "ga4"),
          link(A, ids.sibling, ids.siblingGoogle, "google-ads"),
        ]),
    );
    await conn.tenant.withWorkspace(B, (tx) =>
      tx.insert(connections).values(link(B, ids.brandB, ids.googleB, "google-ads")),
    );
  });

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("replaces the brand's choice as a set, once each, and goes back to none", async () => {
    await conn.tenant.withWorkspace(A, async (tx) => {
      expect(await getLeadActions(tx, ids.brand)).toEqual([]);
      const chosen = [
        { connectionId: ids.google, actionId: "customers/1/conversionActions/2" },
        { connectionId: ids.google, actionId: "customers/1/conversionActions/1" },
        { connectionId: ids.google, actionId: "customers/1/conversionActions/2" },
      ];
      expect(await setLeadActions(tx, ids.brand, chosen)).toBe("saved");
      const saved = await getLeadActions(tx, ids.brand);
      expect(saved).toHaveLength(2);
      expect(saved).toEqual(
        expect.arrayContaining([
          { connectionId: ids.google, actionId: "customers/1/conversionActions/2" },
          { connectionId: ids.google, actionId: "customers/1/conversionActions/1" },
        ]),
      );
      expect(
        await setLeadActions(tx, ids.brand, [{ connectionId: ids.google, actionId: "g/3" }]),
      ).toBe("saved");
      expect(await getLeadActions(tx, ids.brand)).toEqual([
        { connectionId: ids.google, actionId: "g/3" },
      ]);
      expect(await setLeadActions(tx, ids.brand, [])).toBe("saved");
      expect(await getLeadActions(tx, ids.brand)).toEqual([]);
    });
  });

  it("builds a choice from what's saved, under the brand's lock", async () => {
    await conn.tenant.withWorkspace(A, async (tx) => {
      await setLeadActions(tx, ids.brand, [{ connectionId: ids.google, actionId: "g/2" }]);
      expect(
        await setLeadActions(tx, ids.brand, (saved) => [
          ...saved,
          { connectionId: ids.google, actionId: "g/1" },
        ]),
      ).toBe("saved");
      expect(await getLeadActions(tx, ids.brand)).toHaveLength(2);
      expect(await setLeadActions(tx, ids.brand, () => null)).toBe("invalid");
      expect(await getLeadActions(tx, ids.brand)).toHaveLength(2);
      await setLeadActions(tx, ids.brand, []);
    });
  });

  it("refuses actions on another brand's, a non-Google or another workspace's connection", async () => {
    await conn.tenant.withWorkspace(A, async (tx) => {
      for (const connectionId of [
        ids.siblingGoogle,
        ids.ga4,
        ids.meta,
        ids.googleB,
        "not-a-uuid",
      ]) {
        expect(
          await setLeadActions(tx, ids.brand, [{ connectionId, actionId: "g/2" }]),
          connectionId,
        ).toBe("invalid");
      }
      expect(
        await setLeadActions(tx, ids.brand, [{ connectionId: ids.google, actionId: "" }]),
      ).toBe("invalid");
      expect(
        await setLeadActions(tx, ids.archived, [{ connectionId: ids.google, actionId: "g/2" }]),
      ).toBe("missing");
      expect(
        await setLeadActions(
          tx,
          ids.brand,
          Array.from({ length: 201 }, (_, i) => ({ connectionId: ids.google, actionId: `a${i}` })),
        ),
      ).toBe("too_many");
    });
  });

  it("checks in the database that the connection is the brand's own", async () => {
    const error = await conn.tenant
      .withWorkspace(A, (tx) =>
        tx.insert(brandLeadActions).values({
          workspaceId: A,
          brandId: ids.brand,
          connectionId: ids.siblingGoogle,
          actionId: "g/2",
        }),
      )
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    expect(postgresError(error)?.code).toBe("23503");
  });

  it("goes with its connection", async () => {
    await conn.tenant.withWorkspace(A, async (tx) => {
      const temp = randomUUID();
      await tx.insert(connections).values(link(A, ids.brand, temp, "google-ads"));
      await setLeadActions(tx, ids.brand, [{ connectionId: temp, actionId: "g/2" }]);
      await tx.delete(connections).where(eq(connections.id, temp));
      expect(await getLeadActions(tx, ids.brand)).toEqual([]);
    });
  });

  it("is never seen or written from another workspace", async () => {
    await conn.tenant.withWorkspace(A, (tx) =>
      setLeadActions(tx, ids.brand, [{ connectionId: ids.google, actionId: "g/2" }]),
    );
    const seen = await conn.tenant.withWorkspace(B, async (tx) => ({
      rows: await tx.select().from(brandLeadActions),
      helper: await getLeadActions(tx, ids.brand),
      set: await setLeadActions(tx, ids.brand, []),
    }));
    expect(seen).toEqual({ rows: [], helper: [], set: "missing" });
    const error = await conn.tenant
      .withWorkspace(B, (tx) =>
        tx.insert(brandLeadActions).values({
          workspaceId: A,
          brandId: ids.brand,
          connectionId: ids.google,
          actionId: "x",
        }),
      )
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    expect(postgresError(error)?.code).toBe("42501");
    const mine = await conn.tenant.withWorkspace(A, (tx) => getLeadActions(tx, ids.brand));
    expect(mine).toEqual([{ connectionId: ids.google, actionId: "g/2" }]);
  });
});
