// The API keys settings page's reads and writes, against a real database and through withMember as
// the app runs them: each workspace sees and changes only its own keys, only owners and admins
// make or revoke them, and a new key's token never comes back in the list.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  memberships,
  parseApiKey,
  systemDatabase,
  users,
  withMember,
  workspaces,
  type Connection,
  type MembershipRole,
  type ScopedTx,
  type SystemDatabase,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ALL_BRANDS,
  canManageApiKeys,
  NewKeyForm,
  RevokeKeyForm,
  type NewKeyInput,
} from "../lib/api-key-forms.ts";
import { describeKeys, loadApiKeys, makeApiKey, revokeKey } from "../lib/api-keys.ts";

describe("canManageApiKeys", () => {
  it("lets owners and admins manage keys, not members", () => {
    expect(canManageApiKeys("owner")).toBe(true);
    expect(canManageApiKeys("admin")).toBe(true);
    expect(canManageApiKeys("member")).toBe(false);
  });
});

describe("NewKeyForm", () => {
  const base = { slug: "demo", name: "Looker", scope: ALL_BRANDS };

  it("trims the name and makes a key see shared targets only unless asked", () => {
    expect(NewKeyForm.parse({ ...base, name: "  Looker  " })).toEqual({
      ...base,
      visibility: "shared",
    });
  });

  it("refuses a blank or overlong name, an unknown scope or visibility", () => {
    for (const bad of [
      { ...base, name: "   " },
      { ...base, name: "x".repeat(201) },
      { ...base, scope: "some-brand" },
      { ...base, visibility: "everyone" },
    ]) {
      expect(NewKeyForm.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("takes only a key id to revoke", () => {
    expect(RevokeKeyForm.safeParse({ slug: "demo", keyId: "abcdefgh12345678" }).success).toBe(true);
    expect(RevokeKeyForm.safeParse({ slug: "demo", keyId: "bck_x" }).success).toBe(false);
  });
});

describe("describeKeys", () => {
  const key = {
    keyId: "k",
    name: "n",
    targetVisibility: "shared" as const,
    createdAt: new Date(0),
    lastUsedAt: null,
    revokedAt: null,
  };

  it("names the scope, and says so when the key's brand is archived", () => {
    const rows = describeKeys(
      [
        { ...key, brandId: null },
        { ...key, brandId: "c1", targetVisibility: "internal" },
        { ...key, brandId: "gone" },
      ],
      [
        {
          id: "c1",
          name: "Store",
          reportingCurrency: "USD",
          reportingTimeZone: "UTC",
          businessType: "online_store",
          accentColor: null,
          logoBackground: null,
          logo: null,
        },
      ],
    );
    expect(rows.map((r) => [r.scope, r.internal, r.stopped])).toEqual([
      ["All brands", false, false],
      ["Store", true, false],
      ["An archived brand", false, true],
    ]);
  });
});

const A = randomUUID();
const B = randomUUID();
const brandA = randomUUID();
const archivedA = randomUUID();
const brandB = randomUUID();
const owner = randomUUID();
const member = randomUUID();
const ownerB = randomUUID();

describe.runIf(adminUrl)("API keys settings", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let system: SystemDatabase;

  /** Runs `fn` as `userId` in `workspaceId`, as inWorkspace does. */
  const as = <T>(
    userId: string,
    workspaceId: string,
    fn: (tx: ScopedTx, role: MembershipRole) => Promise<T>,
  ) => withMember(conn.tenant, userId, workspaceId, fn);
  const make = (userId: string, workspaceId: string, input: Partial<NewKeyInput> = {}) =>
    as(userId, workspaceId, (tx, role) =>
      makeApiKey(
        tx,
        { workspaceId, userId, role },
        { name: "Looker", scope: ALL_BRANDS, visibility: "shared", ...input },
      ),
    );
  const load = (userId: string, workspaceId: string) =>
    as(userId, workspaceId, (tx) => loadApiKeys(tx, workspaceId));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_api_keys");
    conn = connect(db.appUrl, { max: 2 });
    system = systemDatabase(db.systemUrl);
    for (const id of [owner, member, ownerB]) {
      await conn.tenant.withUser(id, (tx) =>
        tx.insert(users).values({ id, email: `${id}@example.com` }),
      );
    }
    const brand = (workspaceId: string, id: string, name: string, archived = false) => ({
      workspaceId,
      id,
      name,
      reportingTimeZone: "UTC",
      reportingCurrency: "USD",
      ...(archived ? { archivedAt: new Date() } : {}),
    });
    await conn.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "Alpha", slug: "alpha" });
      await tx
        .insert(brands)
        .values([brand(A, brandA, "Store A"), brand(A, archivedA, "Old", true)]);
      await tx.insert(memberships).values([
        { workspaceId: A, userId: owner, role: "owner" },
        { workspaceId: A, userId: member, role: "member" },
      ]);
    });
    await conn.tenant.withWorkspace(B, async (tx) => {
      await tx.insert(workspaces).values({ id: B, name: "Bravo", slug: "bravo" });
      await tx.insert(brands).values(brand(B, brandB, "Store B"));
      await tx.insert(memberships).values({ workspaceId: B, userId: ownerB, role: "owner" });
    });
  }, 120_000);

  afterAll(async () => {
    await system?.close();
    await conn?.close();
    await db?.drop();
  });

  it("makes a working key and never lists its token", async () => {
    const made = await make(owner, A, { name: "Dashboards", visibility: "internal" });
    if (!made.ok) throw new Error(made.error);
    expect(made.name).toBe("Dashboards");
    // The key's id comes back with it, so the page can mark the new key in the list.
    expect(made.keyId).toBe(parseApiKey(made.token)?.keyId);
    expect(await system.authenticateApiKey(made.token)).toMatchObject({
      workspaceId: A,
      brandId: null,
      targetVisibility: "internal",
    });
    const secret = parseApiKey(made.token)?.secret as string;
    const listed = await load(owner, A);
    const row = listed.keys.find((k) => k.name === "Dashboards");
    expect(row).toMatchObject({ scope: "All brands", internal: true, revokedAt: null });
    const json = JSON.stringify(listed);
    expect(json).not.toContain(made.token);
    expect(json).not.toContain(secret);
  });

  it("scopes a key to one of the workspace's brands, shared targets only", async () => {
    const made = await make(owner, A, { name: "Portal", scope: brandA });
    if (!made.ok) throw new Error(made.error);
    expect(await system.authenticateApiKey(made.token)).toMatchObject({
      brandId: brandA,
      targetVisibility: "shared",
    });
    const { keys, brands: scopes } = await load(owner, A);
    expect(keys.find((k) => k.name === "Portal")?.scope).toBe("Store A");
    // Archived brands can't be queried, so they aren't offered.
    expect(scopes.map((c) => c.id)).toEqual([brandA]);
    expect(await make(owner, A, { scope: brandA, visibility: "internal" })).toMatchObject({
      ok: false,
      field: "visibility",
    });
    expect(await make(owner, A, { scope: archivedA })).toMatchObject({ ok: false, field: "scope" });
  });

  it("lets only owners and admins make or revoke keys", async () => {
    expect(await make(member, A)).toMatchObject({ ok: false });
    const made = await make(owner, A, { name: "Kept" });
    if (!made.ok) throw new Error(made.error);
    const { keyId } = parseApiKey(made.token) as { keyId: string };
    expect(await as(member, A, (tx, role) => revokeKey(tx, { workspaceId: A, role }, keyId))).toBe(
      "forbidden",
    );
    // Members still see the list, read-only.
    expect((await load(member, A)).keys.map((k) => k.keyId)).toContain(keyId);
    expect(await system.authenticateApiKey(made.token)).not.toBeNull();
  });

  it("revokes a key at once, and only once", async () => {
    const made = await make(owner, A, { name: "Old" });
    if (!made.ok) throw new Error(made.error);
    const { keyId } = parseApiKey(made.token) as { keyId: string };
    const revoke = () => as(owner, A, (tx, role) => revokeKey(tx, { workspaceId: A, role }, keyId));
    expect(await revoke()).toBe("revoked");
    expect(await revoke()).toBe("missing");
    expect(await system.authenticateApiKey(made.token)).toBeNull();
    const row = (await load(owner, A)).keys.find((k) => k.keyId === keyId);
    expect(row?.revokedAt).toBeInstanceOf(Date);
  });

  it("keeps each workspace's keys and brands to itself", async () => {
    const theirs = await make(ownerB, B, { name: "Bravo key" });
    if (!theirs.ok) throw new Error(theirs.error);
    const { keyId } = parseApiKey(theirs.token) as { keyId: string };
    // A's owner never sees B's keys or brands...
    const seen = await load(owner, A);
    expect(seen.keys.map((k) => k.keyId)).not.toContain(keyId);
    expect(seen.brands.map((c) => c.id)).not.toContain(brandB);
    // ...can't scope a key to B's brand...
    expect(await make(owner, A, { scope: brandB })).toMatchObject({ ok: false, field: "scope" });
    // ...nor revoke B's key, even naming B's workspace from inside A.
    for (const workspaceId of [A, B]) {
      expect(await as(owner, A, (tx, role) => revokeKey(tx, { workspaceId, role }, keyId))).toBe(
        "missing",
      );
    }
    expect(await system.authenticateApiKey(theirs.token)).not.toBeNull();
    // And B's owner can't open A at all.
    await expect(load(ownerB, A)).rejects.toThrow("not a member");
  });
});
