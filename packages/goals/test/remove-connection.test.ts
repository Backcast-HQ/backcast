// Removing a brand's connection (removeConnection in @backcast/db, then settleRemovedEfforts): it's
// marked removed and leaves every page and switch at once, with its login links; logins go only when
// asked and no other connection uses them; efforts discovered only from it go unless a person has
// worked on them, and the ones left get their dates from the campaigns they still hold. Its data and
// sync state stay until the purge (purgeSteps, purgeStep, finishConnectionPurge, as the worker's
// connection.purge job runs them) deletes them and then the connection. Only the brand's own
// connection, and only inside its workspace.
import { randomUUID } from "node:crypto";
import {
  adCampaigns,
  brands,
  connect,
  connectionLogins,
  connections,
  effortLinks,
  ConnectionRemovingError,
  efforts,
  finishConnectionPurge,
  linkLogin,
  listBrandConnections,
  listWorkspaceConnections,
  logins,
  purgeStep,
  purgeSteps,
  rawRecords,
  removeConnection,
  saveConnection,
  setConnectionSwitches,
  syncState,
  targets,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { settleRemovedEfforts } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const ids = {
  brandA: randomUUID(),
  brandA2: randomUUID(),
  brandB: randomUUID(),
  gone: randomUUID(),
  kept: randomUUID(),
  otherBrand: randomUUID(),
  inB: randomUUID(),
  login: randomUUID(),
  onlyLogin: randomUUID(),
  keptLogin: randomUUID(),
  freshLogin: randomUUID(),
  untouched: randomUUID(),
  renamed: randomUUID(),
  shared: randomUUID(),
  targeted: randomUUID(),
  manual: randomUUID(),
  merged: randomUUID(),
  undated: randomUUID(),
};

const connection = (workspaceId: string, brandId: string, id: string) => ({
  workspaceId,
  id,
  brandId,
  provider: "meta-ads",
  externalAccountId: `act_${id.slice(0, 8)}`,
  name: "Ads account",
});

const effort = (id: string, over: Partial<typeof efforts.$inferInsert> = {}) => ({
  workspaceId: A,
  id,
  brandId: ids.brandA,
  name: "Campaign",
  channel: "paid_social" as const,
  origin: "discovered" as const,
  ...over,
});

const link = (
  connectionId: string,
  externalId: string,
  effortId: string,
  days: { firstDay?: string; lastDay?: string } = {},
) => ({
  workspaceId: A,
  brandId: ids.brandA,
  connectionId,
  objectType: "ad_campaign" as const,
  externalId,
  effortId,
  ...days,
});

const data = (workspaceId: string, connectionId: string) => ({
  raw: {
    workspaceId,
    connectionId,
    stream: "campaign_performance_daily",
    date: "2026-12-01",
    rowKey: '["1"]',
    payload: { spend: "1.00" },
    runId: randomUUID(),
  },
  campaign: { workspaceId, connectionId, campaignId: "1", name: "Campaign" },
  state: { workspaceId, connectionId, stream: "campaign_performance_daily", status: "ok" as const },
});

/** What the remove action does, in one transaction. */
async function remove(tx: ScopedTx, brandId: string, connectionId: string, removeLogins = false) {
  const removed = await removeConnection(tx, brandId, connectionId, { removeLogins });
  if (!removed) return null;
  return {
    efforts: await settleRemovedEfforts(tx, brandId, removed.efforts),
    logins: removed.logins,
  };
}

/** What the connection.purge job does, each step in its own transaction there. */
async function purge(tx: ScopedTx, connectionId: string) {
  for (const step of await purgeSteps(tx, connectionId)) await purgeStep(tx, connectionId, step);
  const done = await finishConnectionPurge(tx, connectionId);
  if (!done) return null;
  return settleRemovedEfforts(tx, done.brandId, done.efforts);
}

describe.runIf(adminUrl)("removing a connection", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(A, fn);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_remove_connection");
    conn = connect(db.appUrl, { max: 2 });
    await inA(async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "a", slug: "remove-a" });
      for (const id of [ids.brandA, ids.brandA2]) {
        await tx.insert(brands).values({
          workspaceId: A,
          id,
          name: "brand",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
      }
      await tx
        .insert(connections)
        .values([
          connection(A, ids.brandA, ids.gone),
          connection(A, ids.brandA, ids.kept),
          connection(A, ids.brandA2, ids.otherBrand),
        ]);
      const login = (id: string, identityKey: string) => ({
        workspaceId: A,
        id,
        provider: "meta-ads",
        label: "Meta",
        identityKey,
      });
      await tx.insert(logins).values([
        login(ids.login, "1"),
        // Signed in long ago, so nothing is waiting to use it.
        { ...login(ids.onlyLogin, "2"), updatedAt: new Date(Date.now() - 2 * 3_600_000) },
        login(ids.keptLogin, "3"),
        // Signed in again just now: maybe in the account picker, about to connect another.
        login(ids.freshLogin, "4"),
      ]);
      const linkLogin = (connectionId: string, loginId: string, priority: number) => ({
        workspaceId: A,
        connectionId,
        loginId,
        provider: "meta-ads",
        priority,
      });
      await tx
        .insert(connectionLogins)
        .values([
          linkLogin(ids.gone, ids.login, 0),
          linkLogin(ids.kept, ids.login, 0),
          linkLogin(ids.gone, ids.onlyLogin, 1),
          linkLogin(ids.gone, ids.freshLogin, 2),
          linkLogin(ids.otherBrand, ids.keptLogin, 0),
        ]);
      await tx.execute(
        sql`select ensure_month_partitions('raw.records'::regclass, '2026-12-01'::date, '2026-12-01'::date)`,
      );
      for (const id of [ids.gone, ids.kept]) {
        const d = data(A, id);
        await tx.insert(rawRecords).values(d.raw);
        await tx.insert(adCampaigns).values(d.campaign);
        await tx.insert(syncState).values(d.state);
      }
      await tx.insert(efforts).values([
        effort(ids.untouched),
        effort(ids.renamed, {
          name: "Our name",
          nameEdited: true,
          startsOn: "2026-01-01",
          endsOn: "2026-01-31",
        }),
        effort(ids.shared, { startsOn: "2026-01-01", endsOn: "2026-03-31" }),
        effort(ids.targeted),
        effort(ids.manual, { origin: "manual" }),
        effort(ids.merged, { merged: true }),
        effort(ids.undated, { startsOn: "2026-01-01", endsOn: "2026-03-31" }),
      ]);
      await tx.insert(effortLinks).values([
        link(ids.gone, "1", ids.untouched),
        link(ids.gone, "2", ids.renamed),
        link(ids.gone, "3", ids.shared, { firstDay: "2026-01-01", lastDay: "2026-03-31" }),
        link(ids.kept, "3", ids.shared, { firstDay: "2026-02-01", lastDay: "2026-02-28" }),
        link(ids.gone, "4", ids.targeted),
        link(ids.gone, "5", ids.manual),
        // An effort a person merged into, left holding one campaign from the account removed.
        link(ids.gone, "6", ids.merged),
        // Dated by the account removed; its other campaign has no days yet.
        link(ids.gone, "8", ids.undated, { firstDay: "2026-01-01", lastDay: "2026-03-31" }),
        link(ids.kept, "8", ids.undated),
      ]);
      await tx.insert(targets).values({
        workspaceId: A,
        id: randomUUID(),
        brandId: ids.brandA,
        effortId: ids.targeted,
        metricKey: "spend",
        rule: "stay_below",
        period: "month",
      });
    });
    await conn.tenant.withWorkspace(B, async (tx) => {
      await tx.insert(workspaces).values({ id: B, name: "b", slug: "remove-b" });
      await tx.insert(brands).values({
        workspaceId: B,
        id: ids.brandB,
        name: "brand",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      });
      await tx.insert(connections).values(connection(B, ids.brandB, ids.inB));
    });
  });

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("never reaches another workspace's connection, or another brand's", async () => {
    await conn.tenant.withWorkspace(B, async (tx) => {
      expect(await remove(tx, ids.brandA, ids.gone, true)).toBeNull();
    });
    await inA(async (tx) => {
      expect(await remove(tx, ids.brandB, ids.inB, true)).toBeNull();
      expect(await remove(tx, ids.brandA, ids.otherBrand, true)).toBeNull();
    });
    const left = await inA((tx) => tx.select({ id: connections.id }).from(connections));
    expect(left.map((r) => r.id).sort()).toEqual([ids.gone, ids.kept, ids.otherBrand].sort());
    const inB = await conn.tenant.withWorkspace(B, (tx) =>
      tx.select({ id: connections.id }).from(connections),
    );
    expect(inB.map((r) => r.id)).toEqual([ids.inB]);
  });

  it("takes the connection off at once, with its links and the logins only it used", async () => {
    expect(await inA((tx) => remove(tx, ids.brandA, ids.gone, true))).toEqual({
      efforts: 1,
      logins: 1,
    });
    await inA(async (tx) => {
      const of = (rows: { connectionId: string }[]) => rows.map((r) => r.connectionId).sort();
      const [marked] = await tx
        .select({
          enabled: connections.enabled,
          inReports: connections.inReports,
          removedAt: connections.removedAt,
        })
        .from(connections)
        .where(eq(connections.id, ids.gone));
      expect(marked).toMatchObject({ enabled: false, inReports: false });
      expect(marked?.removedAt).toBeInstanceOf(Date);
      // Gone from the page, though its data waits for the purge.
      const listed = await listBrandConnections(tx, ids.brandA);
      expect(listed.map((c) => c.id)).toEqual([ids.kept]);
      const health = await listWorkspaceConnections(tx);
      expect(health.map((c) => c.id)).not.toContain(ids.gone);
      expect(of(await tx.select().from(rawRecords))).toEqual([ids.gone, ids.kept].sort());
      expect(of(await tx.select().from(connectionLogins))).toEqual(
        [ids.kept, ids.otherBrand].sort(),
      );
      expect(of(await tx.select().from(effortLinks))).toEqual([ids.kept, ids.kept]);
      // The shared login, another brand's and one just signed in stay; the old one only this
      // connection used is gone.
      const left = await tx.select({ id: logins.id }).from(logins);
      expect(left.map((l) => l.id).sort()).toEqual(
        [ids.login, ids.keptLogin, ids.freshLogin].sort(),
      );
    });
  });

  it("deletes only the efforts nobody worked on that no other account feeds", async () => {
    const left = await inA((tx) => tx.select({ id: efforts.id }).from(efforts));
    expect(left.map((r) => r.id).sort()).toEqual(
      [ids.renamed, ids.shared, ids.targeted, ids.manual, ids.merged, ids.undated].sort(),
    );
  });

  it("dates an effort that stays from the campaigns it still holds", async () => {
    const [shared] = await inA((tx) =>
      tx
        .select({ startsOn: efforts.startsOn, endsOn: efforts.endsOn })
        .from(efforts)
        .where(eq(efforts.id, ids.shared)),
    );
    expect(shared).toEqual({ startsOn: "2026-02-01", endsOn: "2026-02-28" });
    const [undated] = await inA((tx) =>
      tx
        .select({ startsOn: efforts.startsOn, endsOn: efforts.endsOn })
        .from(efforts)
        .where(eq(efforts.id, ids.undated)),
    );
    expect(undated).toEqual({ startsOn: null, endsOn: null });
    // One left with no campaigns at all keeps no dates from the account removed either.
    const [renamed] = await inA((tx) =>
      tx
        .select({ startsOn: efforts.startsOn, endsOn: efforts.endsOn })
        .from(efforts)
        .where(eq(efforts.id, ids.renamed)),
    );
    expect(renamed).toEqual({ startsOn: null, endsOn: null });
  });

  it("never turns a removed connection back on, reconnects it, or links a login to it", async () => {
    await inA(async (tx) => {
      expect(await setConnectionSwitches(tx, ids.brandA, ids.gone, { inReports: true })).toBe(
        false,
      );
      expect(await linkLogin(tx, A, ids.gone, ids.login)).toBe(false);
    });
    await expect(
      inA((tx) =>
        saveConnection(tx, A, {
          brandId: ids.brandA,
          provider: "meta-ads",
          externalAccountId: `act_${ids.gone.slice(0, 8)}`,
          name: "Ads account",
          config: {},
          accountTimeZone: null,
          accountCurrency: null,
        }),
      ),
    ).rejects.toBeInstanceOf(ConnectionRemovingError);
  });

  it("purges its data, then the connection, settling what a late discovery linked", async () => {
    // A discovery still running at the removal links a campaign to a new effort afterwards.
    const late = randomUUID();
    await inA(async (tx) => {
      await tx.insert(efforts).values(effort(late));
      await tx.insert(effortLinks).values(link(ids.gone, "late", late));
    });
    // Not from another workspace: RLS hides it there.
    expect(await conn.tenant.withWorkspace(B, (tx) => purge(tx, ids.gone))).toBeNull();
    expect(await inA((tx) => purge(tx, ids.gone))).toBe(1);
    await inA(async (tx) => {
      const of = (rows: { connectionId: string }[]) => rows.map((r) => r.connectionId).sort();
      expect(of(await tx.select().from(rawRecords))).toEqual([ids.kept]);
      expect(of(await tx.select().from(adCampaigns))).toEqual([ids.kept]);
      expect(of(await tx.select().from(syncState))).toEqual([ids.kept]);
      expect(of(await tx.select().from(effortLinks))).toEqual([ids.kept, ids.kept]);
      const left = await tx.select({ id: connections.id }).from(connections);
      expect(left.map((r) => r.id).sort()).toEqual([ids.kept, ids.otherBrand].sort());
      expect(await tx.select().from(efforts).where(eq(efforts.id, late))).toEqual([]);
    });
    // Run again, it finds nothing to do.
    expect(await inA((tx) => purge(tx, ids.gone))).toBeNull();
  });

  it("never purges a connection that wasn't removed", async () => {
    await inA(async (tx) => {
      expect(await purgeSteps(tx, ids.kept)).toEqual([]);
      const month = { table: "raw.records", from: "2026-12-01", to: "2027-01-01" };
      expect(await purgeStep(tx, ids.kept, month)).toBe(0);
      expect(await purgeStep(tx, ids.kept, { table: "wh.ad_campaigns" })).toBe(0);
      expect(await finishConnectionPurge(tx, ids.kept)).toBeNull();
      const of = (rows: { connectionId: string }[]) => rows.map((r) => r.connectionId);
      expect(of(await tx.select().from(rawRecords))).toEqual([ids.kept]);
      expect(of(await tx.select().from(adCampaigns))).toEqual([ids.kept]);
      const left = await tx
        .select({ id: connections.id })
        .from(connections)
        .where(eq(connections.id, ids.kept));
      expect(left).toHaveLength(1);
    });
  });

  it("keeps every login unless asked", async () => {
    expect(await inA((tx) => remove(tx, ids.brandA2, ids.otherBrand))).toEqual({
      efforts: 0,
      logins: 0,
    });
    const left = await inA((tx) => tx.select({ id: logins.id }).from(logins));
    expect(left.map((l) => l.id).sort()).toEqual([ids.login, ids.keptLogin, ids.freshLogin].sort());
  });

  it("removes an account with more efforts than one statement can name", async () => {
    const big = randomUUID();
    const n = 2500;
    const made = Array.from({ length: n }, () => randomUUID());
    await inA(async (tx) => {
      await tx.insert(connections).values(connection(A, ids.brandA, big));
      await tx.insert(efforts).values(made.map((id) => effort(id)));
      await tx.insert(effortLinks).values(made.map((id, i) => link(big, `big-${i}`, id)));
    });
    expect(await inA((tx) => remove(tx, ids.brandA, big))).toEqual({ efforts: n, logins: 0 });
  });

  it("says when there's nothing left to remove", async () => {
    expect(await inA((tx) => remove(tx, ids.brandA, ids.gone))).toBeNull();
  });
});
