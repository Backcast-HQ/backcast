// Engagements, efforts, links and targets (migration 0014, ADR 0011): tenant isolation, rows that
// must share a client, links that keep their effort, and targets on exactly one owner.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  apiKeys,
  clients,
  connect,
  connections,
  effortLinks,
  efforts,
  engagements,
  postgresError,
  targets,
  targetVersions,
  workspaces,
  type Connection,
  type ScopedTx,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const clientA = randomUUID();
const clientA2 = randomUUID();
const clientB = randomUUID();
const connA = randomUUID();
const connA2 = randomUUID();
const connB = randomUUID();

async function failure(promise: Promise<unknown>) {
  return postgresError(
    await promise.then(
      () => undefined,
      (e: unknown) => e,
    ),
  );
}

const client = (workspaceId: string, id: string) => ({
  workspaceId,
  id,
  name: "Store",
  reportingTimeZone: "America/New_York",
  reportingCurrency: "USD",
});
const connection = (workspaceId: string, clientId: string, id: string) => ({
  workspaceId,
  id,
  clientId,
  provider: "meta-ads",
  externalAccountId: `act_${id.slice(0, 8)}`,
  name: "Ads",
});
const effort = (
  workspaceId: string,
  clientId: string,
  over: Partial<typeof efforts.$inferInsert> = {},
) => ({
  workspaceId,
  id: randomUUID(),
  clientId,
  name: "Spring sale",
  channel: "paid_social" as const,
  origin: "discovered" as const,
  ...over,
});

describe.runIf(adminUrl)("goals tables", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(A, fn);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_goals");
    c = connect(db.appUrl, { max: 2 });
    await c.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "a", slug: "goals-a" });
      await tx.insert(clients).values([client(A, clientA), client(A, clientA2)]);
      await tx
        .insert(connections)
        .values([connection(A, clientA, connA), connection(A, clientA2, connA2)]);
    });
    await c.tenant.withWorkspace(B, async (tx) => {
      await tx.insert(workspaces).values({ id: B, name: "b", slug: "goals-b" });
      await tx.insert(clients).values(client(B, clientB));
      await tx.insert(connections).values(connection(B, clientB, connB));
      const e = effort(B, clientB);
      await tx.insert(efforts).values(e);
      const engB = randomUUID();
      await tx
        .insert(engagements)
        .values({ workspaceId: B, id: engB, clientId: clientB, name: "B" });
      const targetB = randomUUID();
      await tx.insert(targets).values({
        workspaceId: B,
        id: targetB,
        clientId: clientB,
        engagementId: engB,
        reads: "client",
        metricKey: "revenue",
        rule: "reach",
        period: "month",
      });
      await tx
        .insert(targetVersions)
        .values({ workspaceId: B, targetId: targetB, validFrom: "2026-01-01", value: "1" });
      await tx.insert(effortLinks).values({
        workspaceId: B,
        clientId: clientB,
        connectionId: connB,
        objectType: "ad_campaign",
        externalId: "b-campaign",
        effortId: e.id,
      });
    });
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("starts an effort live and unassigned, with its name not yet edited", async () => {
    const e = effort(A, clientA);
    const [row] = await inA((tx) => tx.insert(efforts).values(e).returning());
    expect(row).toMatchObject({
      engagementId: null,
      status: "active",
      nameEdited: false,
      datesEdited: false,
    });
  });

  it("shows a workspace only its own rows in every goals table", async () => {
    const seen = await inA(async (tx) => ({
      efforts: (await tx.select().from(efforts)).map((r) => r.workspaceId),
      links: await tx.select().from(effortLinks),
      engagements: (await tx.select().from(engagements)).filter((r) => r.workspaceId !== A),
      targets: (await tx.select().from(targets)).filter((r) => r.workspaceId !== A),
      versions: (await tx.select().from(targetVersions)).filter((r) => r.workspaceId !== A),
    }));
    expect(new Set(seen.efforts)).toEqual(new Set([A]));
    expect(seen).toMatchObject({ links: [], engagements: [], targets: [], versions: [] });
  });

  it("only assigns an effort to an engagement of the same client", async () => {
    const other = { workspaceId: A, id: randomUUID(), clientId: clientA2, name: "Holiday" };
    await inA((tx) => tx.insert(engagements).values(other));
    const err = await failure(
      inA((tx) => tx.insert(efforts).values(effort(A, clientA, { engagementId: other.id }))),
    );
    expect(err?.code).toBe("23503");
  });

  it("only links an effort to its own client's connection, and one effort per object", async () => {
    const e = effort(A, clientA);
    await inA((tx) => tx.insert(efforts).values(e));
    const link = {
      workspaceId: A,
      clientId: clientA,
      effortId: e.id,
      objectType: "ad_campaign" as const,
      externalId: "c-1",
    };
    // Another client's connection: refused, so a merge can't pull in another client's campaign.
    expect(
      (await failure(inA((tx) => tx.insert(effortLinks).values({ ...link, connectionId: connA2 }))))
        ?.code,
    ).toBe("23503");
    await inA((tx) => tx.insert(effortLinks).values({ ...link, connectionId: connA }));
    const second = effort(A, clientA);
    await inA((tx) => tx.insert(efforts).values(second));
    const dup = await failure(
      inA((tx) =>
        tx.insert(effortLinks).values({ ...link, connectionId: connA, effortId: second.id }),
      ),
    );
    expect(dup?.code).toBe("23505");
    // An effort with links can't be deleted, only archived.
    const del = await failure(inA((tx) => tx.delete(efforts).where(eq(efforts.id, e.id))));
    expect(del?.code).toBe("23503");
  });

  it("puts a target on exactly one of an engagement or an effort, internal by default", async () => {
    const eng = { workspaceId: A, id: randomUUID(), clientId: clientA, name: "Q1" };
    const e = effort(A, clientA);
    await inA(async (tx) => {
      await tx.insert(engagements).values(eng);
      await tx.insert(efforts).values(e);
    });
    const base = {
      workspaceId: A,
      clientId: clientA,
      metricKey: "revenue",
      rule: "reach" as const,
      period: "month" as const,
    };
    const both = await failure(
      inA((tx) =>
        tx.insert(targets).values({
          ...base,
          id: randomUUID(),
          engagementId: eng.id,
          effortId: e.id,
          reads: "client",
        }),
      ),
    );
    expect(both?.code).toBe("23514");
    const neither = await failure(
      inA((tx) => tx.insert(targets).values({ ...base, id: randomUUID() })),
    );
    expect(neither?.code).toBe("23514");
    // An engagement's target says what it reads; an effort's doesn't.
    const noReads = await failure(
      inA((tx) => tx.insert(targets).values({ ...base, id: randomUUID(), engagementId: eng.id })),
    );
    expect(noReads?.code).toBe("23514");
    const id = randomUUID();
    const [t] = await inA((tx) =>
      tx
        .insert(targets)
        .values({ ...base, id, effortId: e.id })
        .returning(),
    );
    expect(t?.visibility).toBe("internal");
    await inA((tx) =>
      tx
        .insert(targetVersions)
        .values({ workspaceId: A, targetId: id, validFrom: "2026-01-01", value: "50000" }),
    );
    const backwards = await failure(
      inA((tx) =>
        tx.insert(targetVersions).values({
          workspaceId: A,
          targetId: id,
          validFrom: "2026-03-01",
          validTo: "2026-02-01",
          value: "1",
        }),
      ),
    );
    expect(backwards?.code).toBe("23514");
  });

  it("gives API keys client-only target visibility by default", async () => {
    const [key] = await inA((tx) =>
      tx
        .insert(apiKeys)
        .values({
          workspaceId: A,
          keyId: "abcdefghij012345",
          name: "k",
          secretHash: "0".repeat(64),
        })
        .returning(),
    );
    expect(key?.targetVisibility).toBe("client");
  });

  it("never lets one workspace write goals rows into another", async () => {
    // Each write starts only when awaited, so no refusal goes unhandled.
    const writes = [
      () => inA((tx) => tx.insert(efforts).values(effort(B, clientB))),
      () =>
        inA((tx) =>
          tx
            .insert(engagements)
            .values({ workspaceId: B, id: randomUUID(), clientId: clientB, name: "x" }),
        ),
      () =>
        inA((tx) =>
          tx.insert(targets).values({
            workspaceId: B,
            id: randomUUID(),
            clientId: clientB,
            effortId: randomUUID(),
            metricKey: "spend",
            rule: "stay_below",
            period: "month",
          }),
        ),
    ];
    for (const w of writes) expect((await failure(w()))?.code).toBe("42501");
  });

  it("keeps one value in force per day, one target per metric and period, one primary", async () => {
    const e = effort(A, clientA);
    await inA((tx) => tx.insert(efforts).values(e));
    const target = (over: Partial<typeof targets.$inferInsert> = {}) => ({
      workspaceId: A,
      id: randomUUID(),
      clientId: clientA,
      effortId: e.id,
      metricKey: "spend",
      rule: "stay_below" as const,
      period: "month" as const,
      ...over,
    });
    const first = target({ isPrimary: true });
    await inA((tx) => tx.insert(targets).values(first));
    // The same metric and period again: refused. Another revenue choice or period is a new target.
    expect((await failure(inA((tx) => tx.insert(targets).values(target()))))?.code).toBe("23505");
    await inA((tx) => tx.insert(targets).values(target({ period: "quarter" })));
    // A second primary on the same effort: refused.
    expect(
      (
        await failure(
          inA((tx) => tx.insert(targets).values(target({ metricKey: "clicks", isPrimary: true }))),
        )
      )?.code,
    ).toBe("23505");
    const version = (validFrom: string, validTo: string | null) => ({
      workspaceId: A,
      targetId: first.id,
      validFrom,
      validTo,
      value: "100",
    });
    await inA((tx) => tx.insert(targetVersions).values(version("2026-01-01", "2026-03-01")));
    // Overlapping the first: refused. Starting the day it ends: fine.
    expect(
      (await failure(inA((tx) => tx.insert(targetVersions).values(version("2026-02-01", null)))))
        ?.code,
    ).toBe("23P01");
    await inA((tx) => tx.insert(targetVersions).values(version("2026-03-01", null)));
    expect(
      (await failure(inA((tx) => tx.insert(targetVersions).values(version("2026-06-01", null)))))
        ?.code,
    ).toBe("23P01");
  });
});
