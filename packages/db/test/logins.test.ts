// Logins, their credentials and their links to connections (migration 0010, ADR 0010): tenant
// isolation, links only within a workspace and a provider, one login per identity, ordered links,
// and credentials that stay sealed.
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  connectionLogins,
  connections,
  holdLogin,
  listLogins,
  loginBrandConnections,
  markLoginReauth,
  loginCredentials,
  providerConnections,
  logins,
  postgresError,
  removeLogin,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const SEALED = "tv1.1.c2VhbGVk";
const ids = {
  brandA: randomUUID(),
  brandA2: randomUUID(),
  brandB: randomUUID(),
  googleA: randomUUID(), // brand A's Google Ads account
  googleA2: randomUUID(), // brand A2's Google Ads account
  metaA: randomUUID(),
  googleB: randomUUID(),
  loginA: randomUUID(), // a Google login in A
  loginA2: randomUUID(), // a second Google login in A
  loginB: randomUUID(),
  metaLoginA: randomUUID(), // a Meta login in A, serving nothing
};

async function failure(promise: Promise<unknown>) {
  return postgresError(
    await promise.then(
      () => undefined,
      (e: unknown) => e,
    ),
  );
}

const connection = (workspaceId: string, brandId: string, id: string, provider: string) => ({
  workspaceId,
  id,
  brandId,
  provider,
  externalAccountId: id,
  name: provider,
});
const login = (workspaceId: string, id: string, identityKey: string, provider = "google-ads") => ({
  workspaceId,
  id,
  provider,
  label: "Google",
  identityKey,
});
const link = (
  workspaceId: string,
  connectionId: string,
  loginId: string,
  priority: number,
  provider = "google-ads",
) => ({ workspaceId, connectionId, loginId, provider, priority });

describe.runIf(adminUrl)("logins and connection links", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let raw: pg.Client;
  const inA = <T>(fn: Parameters<typeof conn.tenant.withWorkspace<T>>[1]) =>
    conn.tenant.withWorkspace(A, fn);
  const failsInA = (fn: Parameters<typeof conn.tenant.withWorkspace<unknown>>[1]) =>
    failure(conn.tenant.withWorkspace(A, fn));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_logins");
    conn = connect(db.appUrl, { max: 4 });
    raw = new pg.Client({ connectionString: db.appUrl });
    await raw.connect();
    for (const [ws, slug, brandIds] of [
      [A, "alpha", [ids.brandA, ids.brandA2]],
      [B, "bravo", [ids.brandB]],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        for (const id of brandIds) {
          await tx.insert(brands).values({
            workspaceId: ws,
            id,
            name: "brand",
            reportingTimeZone: "UTC",
            reportingCurrency: "USD",
          });
        }
      });
    }
    await inA(async (tx) => {
      await tx
        .insert(connections)
        .values([
          connection(A, ids.brandA, ids.googleA, "google-ads"),
          connection(A, ids.brandA2, ids.googleA2, "google-ads"),
          connection(A, ids.brandA, ids.metaA, "meta-ads"),
        ]);
      await tx
        .insert(logins)
        .values([login(A, ids.loginA, "google-user-1"), login(A, ids.loginA2, "google-user-2")]);
      await tx
        .insert(loginCredentials)
        .values({ workspaceId: A, loginId: ids.loginA, sealed: SEALED });
      // One login serving two brands' accounts, and an account reached by two logins.
      await tx
        .insert(connectionLogins)
        .values([
          link(A, ids.googleA, ids.loginA, 0),
          link(A, ids.googleA, ids.loginA2, 1),
          link(A, ids.googleA2, ids.loginA, 0),
        ]);
    });
    await conn.tenant.withWorkspace(B, async (tx) => {
      await tx.insert(connections).values(connection(B, ids.brandB, ids.googleB, "google-ads"));
      // The same Google user can be a login in another workspace too.
      await tx.insert(logins).values(login(B, ids.loginB, "google-user-1"));
      await tx
        .insert(loginCredentials)
        .values({ workspaceId: B, loginId: ids.loginB, sealed: SEALED });
      await tx.insert(connectionLogins).values(link(B, ids.googleB, ids.loginB, 0));
    });
  });

  afterAll(async () => {
    await raw?.end();
    await conn?.close();
    await db?.drop();
  });

  it("links logins and connections many to many", async () => {
    const links = await inA((tx) =>
      tx.select().from(connectionLogins).orderBy(connectionLogins.priority),
    );
    const byLogin = (id: string) =>
      links.filter((l) => l.loginId === id).map((l) => l.connectionId);
    expect(byLogin(ids.loginA).sort()).toEqual([ids.googleA, ids.googleA2].sort());
    expect(links.filter((l) => l.connectionId === ids.googleA).map((l) => l.loginId)).toEqual([
      ids.loginA,
      ids.loginA2,
    ]);
  });

  it("shows a workspace only its own logins, credentials and links", async () => {
    const seen = await inA(async (tx) => ({
      logins: (await tx.select().from(logins)).map((r) => r.id).sort(),
      credentials: (await tx.select().from(loginCredentials)).map((r) => r.loginId),
      links: (await tx.select().from(connectionLogins)).length,
    }));
    expect(seen).toEqual({
      logins: [ids.loginA, ids.loginA2].sort(),
      credentials: [ids.loginA],
      links: 3,
    });
    for (const table of ["logins", "login_credentials", "connection_logins"]) {
      const { rows } = await raw.query(`select * from ${table}`);
      expect(rows, table).toEqual([]);
    }
  });

  it("lists a workspace's own logins for one provider, newest first, without credentials", async () => {
    // Signed in again (a trigger stamps updated_at): it comes first.
    await inA((tx) => tx.update(logins).set({ status: "ok" }).where(eq(logins.id, ids.loginA2)));
    const inAList = await inA((tx) => listLogins(tx, "google-ads"));
    expect(inAList.map((l) => l.id)).toEqual([ids.loginA2, ids.loginA]);
    expect(inAList[0]).toMatchObject({
      id: ids.loginA2,
      provider: "google-ads",
      label: "Google",
      status: "ok",
      connections: 1,
    });
    expect(inAList[1]?.connections).toBe(2);
    expect(Object.keys(inAList[0] ?? {}).sort()).toEqual([
      "connections",
      "grantedScopes",
      "id",
      "label",
      "provider",
      "status",
      "updatedAt",
    ]);
    expect(await inA((tx) => listLogins(tx, "meta-ads"))).toEqual([]);
    const inB = await conn.tenant.withWorkspace(B, (tx) => listLogins(tx, "google-ads"));
    expect(inB.map((l) => l.id)).toEqual([ids.loginB]);
    // A login marked dead is changed last, but working ones still come first.
    await inA((tx) => markLoginReauth(tx, A, ids.loginA2));
    try {
      const after = await inA((tx) => listLogins(tx, "google-ads"));
      expect(after.map((l) => [l.id, l.status])).toEqual([
        [ids.loginA, "ok"],
        [ids.loginA2, "reauth_required"],
      ]);
    } finally {
      await inA((tx) => tx.update(logins).set({ status: "ok" }).where(eq(logins.id, ids.loginA2)));
    }
  });

  it("lists every provider's logins in its own workspace only, when no provider is named", async () => {
    await inA((tx) =>
      tx.insert(logins).values(login(A, ids.metaLoginA, "meta-user-1", "meta-ads")),
    );
    try {
      const all = await inA((tx) => listLogins(tx));
      expect(all.map((l) => [l.provider, l.id]).sort()).toEqual(
        [
          ["google-ads", ids.loginA],
          ["google-ads", ids.loginA2],
          ["meta-ads", ids.metaLoginA],
        ].sort(),
      );
      expect(all.find((l) => l.id === ids.metaLoginA)?.connections).toBe(0);
      // B sees only its own, never A's.
      const inB = await conn.tenant.withWorkspace(B, (tx) => listLogins(tx));
      expect(inB.map((l) => l.id)).toEqual([ids.loginB]);
    } finally {
      await inA((tx) => tx.delete(logins).where(eq(logins.id, ids.metaLoginA)));
    }
  });

  it("removes a login with its credentials and links, naming the connections left with none", async () => {
    const only = randomUUID(); // served by the removed login alone
    const shared = randomUUID(); // served by it and another
    const gone = randomUUID();
    const kept = randomUUID();
    await inA(async (tx) => {
      await tx
        .insert(connections)
        .values([
          connection(A, ids.brandA, only, "meta-ads"),
          connection(A, ids.brandA, shared, "meta-ads"),
        ]);
      await tx
        .insert(logins)
        .values([
          login(A, gone, "meta-remove-1", "meta-ads"),
          login(A, kept, "meta-remove-2", "meta-ads"),
        ]);
      await tx.insert(loginCredentials).values({ workspaceId: A, loginId: gone, sealed: SEALED });
      await tx
        .insert(connectionLogins)
        .values([
          link(A, only, gone, 0, "meta-ads"),
          link(A, shared, gone, 0, "meta-ads"),
          link(A, shared, kept, 1, "meta-ads"),
        ]);
    });
    try {
      // Another workspace can't remove it, even by its id.
      expect(await conn.tenant.withWorkspace(B, (tx) => removeLogin(tx, gone))).toBeNull();
      expect(await inA((tx) => removeLogin(tx, gone))).toEqual({
        provider: "meta-ads",
        leftWithout: [only],
      });
      const after = await inA(async (tx) => ({
        login: (await tx.select().from(logins).where(eq(logins.id, gone))).length,
        credentials: (
          await tx.select().from(loginCredentials).where(eq(loginCredentials.loginId, gone))
        ).length,
        links: (await tx.select().from(connectionLogins))
          .filter((l) => l.connectionId === only || l.connectionId === shared)
          .map((l) => [l.connectionId, l.loginId]),
        connections: (await tx.select().from(connections))
          .filter((c) => c.id === only || c.id === shared)
          .map((c) => c.id)
          .sort(),
      }));
      expect(after).toEqual({
        login: 0,
        credentials: 0,
        links: [[shared, kept]],
        // The connections stay, with their history.
        connections: [only, shared].sort(),
      });
      expect(await inA((tx) => removeLogin(tx, gone))).toBeNull();
    } finally {
      await inA(async (tx) => {
        await tx.delete(connections).where(sql`${connections.id} in (${only}, ${shared})`);
        await tx.delete(logins).where(sql`${logins.id} in (${gone}, ${kept})`);
      });
    }
  });

  it("lists a provider's connections across brands, saying which a login serves", async () => {
    const pick = (
      rows: { id: string; brandId: string; servedByLogin: boolean; logins: number }[],
    ) =>
      rows
        .map((r) => ({ id: r.id, brandId: r.brandId, served: r.servedByLogin, logins: r.logins }))
        .sort((a, b) => a.id.localeCompare(b.id));
    const byId = <T extends { id: string }>(rows: T[]) =>
      [...rows].sort((a, b) => a.id.localeCompare(b.id));
    expect(pick(await inA((tx) => providerConnections(tx, "google-ads", ids.loginA)))).toEqual(
      byId([
        { id: ids.googleA, brandId: ids.brandA, served: true, logins: 2 },
        { id: ids.googleA2, brandId: ids.brandA2, served: true, logins: 1 },
      ]),
    );
    expect(pick(await inA((tx) => providerConnections(tx, "google-ads", ids.loginA2)))).toEqual(
      byId([
        { id: ids.googleA, brandId: ids.brandA, served: true, logins: 2 },
        { id: ids.googleA2, brandId: ids.brandA2, served: false, logins: 1 },
      ]),
    );
    const [meta] = await inA((tx) => providerConnections(tx, "meta-ads", ids.loginA));
    expect(meta).toMatchObject({ id: ids.metaA, brandName: "brand", servedByLogin: false });
    // B sees only its own connections, and A's login serves none of them.
    expect(
      pick(
        await conn.tenant.withWorkspace(B, (tx) =>
          providerConnections(tx, "google-ads", ids.loginA),
        ),
      ),
    ).toEqual([{ id: ids.googleB, brandId: ids.brandB, served: false, logins: 1 }]);
  });

  it("lists the brand's connections a login serves, in its own workspace only", async () => {
    expect(await inA((tx) => loginBrandConnections(tx, ids.brandA, ids.loginA))).toEqual([
      ids.googleA,
    ]);
    expect(await inA((tx) => loginBrandConnections(tx, ids.brandA2, ids.loginA))).toEqual([
      ids.googleA2,
    ]);
    expect(await inA((tx) => loginBrandConnections(tx, ids.brandA2, ids.loginA2))).toEqual([]);
    // Another workspace sees none of A's, even with A's ids.
    expect(
      await conn.tenant.withWorkspace(B, (tx) => loginBrandConnections(tx, ids.brandA, ids.loginA)),
    ).toEqual([]);
    expect(
      await conn.tenant.withWorkspace(B, (tx) => loginBrandConnections(tx, ids.brandB, ids.loginB)),
    ).toEqual([ids.googleB]);
    // A removed connection isn't served any more.
    await inA((tx) =>
      tx
        .update(connections)
        .set({ removedAt: new Date(), enabled: false, inReports: false })
        .where(eq(connections.id, ids.googleA)),
    );
    try {
      expect(await inA((tx) => loginBrandConnections(tx, ids.brandA, ids.loginA))).toEqual([]);
    } finally {
      await inA((tx) =>
        tx
          .update(connections)
          .set({ removedAt: null, enabled: true, inReports: true })
          .where(eq(connections.id, ids.googleA)),
      );
    }
  });

  it("holds only its own workspace's login", async () => {
    expect(await inA((tx) => holdLogin(tx, ids.loginA))).toBe(true);
    expect(await conn.tenant.withWorkspace(B, (tx) => holdLogin(tx, ids.loginA))).toBe(false);
  });

  it("refuses links across workspaces or providers", async () => {
    // Another workspace's login, and a Google login on a Meta account.
    expect(
      (
        await failsInA((tx) =>
          tx.insert(connectionLogins).values(link(A, ids.googleA, ids.loginB, 5)),
        )
      )?.code,
    ).toBe("23503");
    expect(
      (
        await failsInA((tx) =>
          tx.insert(connectionLogins).values(link(A, ids.metaA, ids.loginA, 0, "meta-ads")),
        )
      )?.code,
    ).toBe("23503");
    expect(
      (
        await failsInA((tx) =>
          tx.insert(connectionLogins).values(link(A, ids.metaA, ids.loginA, 0, "google-ads")),
        )
      )?.code,
    ).toBe("23503");
  });

  it("keeps one login per identity in a workspace", async () => {
    const dup = await failsInA((tx) =>
      tx.insert(logins).values(login(A, randomUUID(), "google-user-1")),
    );
    expect(dup?.code).toBe("23505");
    // The same identity on another provider is another login.
    await inA((tx) => tx.insert(logins).values(login(A, randomUUID(), "google-user-1", "ga4")));
  });

  it("refuses identity keys with surrounding whitespace, and error messages in links", async () => {
    expect(
      (await failsInA((tx) => tx.insert(logins).values(login(A, randomUUID(), " google-user-9"))))
        ?.code,
    ).toBe("23514");
    expect(
      (
        await failsInA((tx) =>
          tx
            .update(connectionLogins)
            .set({ lastError: "403: customer 123 denied" })
            .where(eq(connectionLogins.loginId, ids.loginA2)),
        )
      )?.code,
    ).toBe("23514");
    await inA((tx) =>
      tx
        .update(connectionLogins)
        .set({ lastError: "AccessDeniedError", failures: 1 })
        .where(eq(connectionLogins.loginId, ids.loginA2)),
    );
  });

  it("keeps link priorities unique per connection, and lets two swap in one transaction", async () => {
    const clash = await failsInA((tx) =>
      tx
        .update(connectionLogins)
        .set({ priority: 0 })
        .where(eq(connectionLogins.loginId, ids.loginA2)),
    );
    expect(clash?.code).toBe("23505");
    await inA(async (tx) => {
      await tx.execute(sql`set constraints connection_logins_priority_key deferred`);
      await tx.execute(sql`
        update connection_logins set priority = 1 - priority
        where connection_id = ${ids.googleA}`);
    });
    const order = await inA((tx) =>
      tx
        .select({ loginId: connectionLogins.loginId })
        .from(connectionLogins)
        .where(eq(connectionLogins.connectionId, ids.googleA))
        .orderBy(connectionLogins.priority),
    );
    expect(order.map((r) => r.loginId)).toEqual([ids.loginA2, ids.loginA]);
  });

  it("refuses writing, changing or deleting another workspace's logins, credentials and links", async () => {
    const intoB = [
      (tx: Parameters<Parameters<typeof conn.tenant.withWorkspace>[1]>[0]) =>
        tx.insert(logins).values(login(B, randomUUID(), "google-user-7")),
      (tx: Parameters<Parameters<typeof conn.tenant.withWorkspace>[1]>[0]) =>
        tx.insert(connectionLogins).values(link(B, ids.googleB, ids.loginB, 9)),
    ];
    for (const write of intoB) expect((await failsInA(write))?.code).toBe("42501");
    // Updates and deletes of B's rows find nothing to touch from A.
    await inA(async (tx) => {
      await tx.update(logins).set({ status: "reauth_required" }).where(eq(logins.id, ids.loginB));
      await tx
        .update(loginCredentials)
        .set({ sealed: SEALED })
        .where(eq(loginCredentials.loginId, ids.loginB));
      await tx.delete(connectionLogins).where(eq(connectionLogins.loginId, ids.loginB));
      await tx.delete(loginCredentials).where(eq(loginCredentials.loginId, ids.loginB));
    });
    // Nor can A move its own login into B.
    expect(
      (
        await failsInA((tx) =>
          tx.update(logins).set({ workspaceId: B }).where(eq(logins.id, ids.loginA2)),
        )
      )?.code,
    ).toBe("42501");
    const inB = await conn.tenant.withWorkspace(B, async (tx) => ({
      status: (await tx.select().from(logins).where(eq(logins.id, ids.loginB)))[0]?.status,
      credentials: (await tx.select().from(loginCredentials)).length,
      links: (await tx.select().from(connectionLogins)).length,
    }));
    expect(inB).toEqual({ status: "ok", credentials: 1, links: 1 });
  });

  it("stores only sealed credentials, and never lists them with logins", async () => {
    for (const sealed of ["ya29.token", '{"accessToken":"plain"}', "tv1.1.", "tv1.0.eA"]) {
      const plain = await failsInA((tx) =>
        tx.insert(loginCredentials).values({ workspaceId: A, loginId: ids.loginA2, sealed }),
      );
      expect(plain?.code, sealed).toBe("23514");
    }
    const listed = await inA((tx) => tx.select().from(logins));
    expect(JSON.stringify(listed)).not.toContain(SEALED);
  });

  it("removes a login's credentials and links with it, and leaves its connections", async () => {
    await inA((tx) => tx.delete(logins).where(eq(logins.id, ids.loginA)));
    const left = await inA(async (tx) => ({
      credentials: (await tx.select().from(loginCredentials)).length,
      links: (await tx.select().from(connectionLogins)).map((l) => l.loginId),
      connections: (await tx.select().from(connections)).length,
    }));
    expect(left).toEqual({ credentials: 0, links: [ids.loginA2], connections: 3 });
  });
});
