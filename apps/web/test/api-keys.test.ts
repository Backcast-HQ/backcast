// The API keys settings page's reads and writes, against a real database and through withMember as
// the app runs them: each workspace sees and changes only its own keys, only owners and admins
// make or revoke them, and a new key's token never comes back in the list. The MCP tab's too:
// only owners and admins turn MCP on and off, and its key stays in its workspace.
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
import {
  describeKeys,
  loadApiKeys,
  loadMcp,
  makeApiKey,
  regenerateMcpKeyFor,
  revokeKey,
  turnOffMcpFor,
  turnOnMcpFor,
} from "../lib/api-keys.ts";
import { BRIDGE_ON_NPM, mcpClientSetups, mcpServerUrl } from "../lib/mcp-setup.ts";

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
    purpose: "api" as const,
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
        { ...key, brandId: null, purpose: "mcp" },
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
    expect(rows.map((r) => [r.scope, r.internal, r.stopped, r.mcp])).toEqual([
      ["All brands", false, false, false],
      ["Store", true, false, false],
      ["An archived brand", false, true, false],
      ["All brands", false, false, true],
    ]);
  });
});

describe("MCP setup", () => {
  const token = `bck_abcdefgh12345678_${"a".repeat(43)}`;

  it("serves at the base URL's /mcp, and has no address without one", () => {
    expect(mcpServerUrl({ BACKCAST_BASE_URL: "https://app.example.com" })).toBe(
      "https://app.example.com/mcp",
    );
    expect(mcpServerUrl({ BACKCAST_BASE_URL: "https://app.example.com/" })).toBe(
      "https://app.example.com/mcp",
    );
    expect(mcpServerUrl({})).toBeNull();
    expect(mcpServerUrl({ BACKCAST_BASE_URL: "not a url" })).toBeNull();
  });

  it("fills the address and key into each client's setup", () => {
    const setups = mcpClientSetups("https://app.example.com/mcp", token);
    expect(setups.map((s) => s.client)).toEqual(["Claude Code", "Cursor", "Claude Desktop"]);
    for (const s of setups) expect(s.code).toContain(token);
    expect(setups[0]?.code).toContain("--transport http backcast https://app.example.com/mcp");
    expect(JSON.parse(setups[1]?.code ?? "")).toEqual({
      mcpServers: {
        backcast: {
          url: "https://app.example.com/mcp",
          headers: { Authorization: `Bearer ${token}` },
        },
      },
    });
    // The bridge takes the host, not /mcp.
    expect(JSON.parse(setups[2]?.code ?? "").mcpServers.backcast.env).toEqual({
      BACKCAST_URL: "https://app.example.com",
      BACKCAST_API_KEY: token,
    });
  });

  it("launches the bridge from a local build until it's on npm, then with npx", () => {
    const desktop = (opts?: { bridgeOnNpm: boolean }) =>
      JSON.parse(mcpClientSetups("https://app.example.com/mcp", token, opts)[2]?.code ?? "")
        .mcpServers.backcast;
    // Off until the maintainer's first publish; the default is the build.
    expect(BRIDGE_ON_NPM).toBe(false);
    expect(desktop()).toEqual(desktop({ bridgeOnNpm: false }));
    expect(desktop({ bridgeOnNpm: false })).toMatchObject({
      command: "node",
      args: ["/path/to/backcast/packages/mcp/dist/cli.js"],
    });
    expect(desktop({ bridgeOnNpm: true })).toEqual({
      command: "npx",
      args: ["-y", "@backcast/mcp"],
      env: { BACKCAST_URL: "https://app.example.com", BACKCAST_API_KEY: token },
    });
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

  it("turns MCP on with a key scoped as asked, regenerates it, and turns it off", async () => {
    const on = (userId: string, scope: string = brandA) =>
      as(userId, A, (tx, role) =>
        turnOnMcpFor(tx, { workspaceId: A, userId, role }, { scope, visibility: "shared" }),
      );
    // Members can't, and changing nothing.
    expect(await on(member)).toMatchObject({ ok: false });
    expect(await as(member, A, (tx, role) => turnOffMcpFor(tx, { workspaceId: A, role }))).toBe(
      "forbidden",
    );
    expect(
      await as(member, A, (tx, role) =>
        regenerateMcpKeyFor(tx, { workspaceId: A, userId: member, role }),
      ),
    ).toMatchObject({ ok: false });
    expect(await as(owner, A, (tx) => loadMcp(tx, A))).toMatchObject({ enabled: false, key: null });
    // Nothing to regenerate before it's on.
    expect(
      await as(owner, A, (tx, role) =>
        regenerateMcpKeyFor(tx, { workspaceId: A, userId: owner, role }),
      ),
    ).toMatchObject({ ok: false });
    // An archived brand, or one with internal targets, is refused.
    expect(await on(owner, archivedA)).toMatchObject({ ok: false, field: "scope" });
    expect(
      await as(owner, A, (tx, role) =>
        turnOnMcpFor(
          tx,
          { workspaceId: A, userId: owner, role },
          { scope: brandA, visibility: "internal" },
        ),
      ),
    ).toMatchObject({ ok: false, field: "visibility" });

    const first = await on(owner);
    if (!first.ok) throw new Error(first.error);
    const loaded = await as(owner, A, (tx) => loadMcp(tx, A));
    expect(loaded).toMatchObject({
      enabled: true,
      key: { keyId: first.keyId, name: "MCP", mcp: true, scope: "Store A" },
    });
    expect(JSON.stringify(loaded)).not.toContain(first.token);
    // The API keys list marks it, never with its token.
    const listed = await load(owner, A);
    expect(listed.keys.find((k) => k.keyId === first.keyId)?.mcp).toBe(true);

    const second = await as(owner, A, (tx, role) =>
      regenerateMcpKeyFor(tx, { workspaceId: A, userId: owner, role }),
    );
    if (!second.ok) throw new Error(second.error);
    expect(await system.authenticateApiKey(first.token)).toBeNull();
    expect(await system.authenticateApiKey(second.token)).toMatchObject({
      brandId: brandA,
      mcpEnabled: true,
    });

    expect(await as(owner, A, (tx, role) => turnOffMcpFor(tx, { workspaceId: A, role }))).toBe(
      "off",
    );
    expect(await system.authenticateApiKey(second.token)).toBeNull();
    expect(await as(owner, A, (tx) => loadMcp(tx, A))).toMatchObject({ enabled: false, key: null });
  });

  it("keeps each workspace's MCP to itself", async () => {
    const theirs = await as(ownerB, B, (tx, role) =>
      turnOnMcpFor(
        tx,
        { workspaceId: B, userId: ownerB, role },
        { scope: ALL_BRANDS, visibility: "shared" },
      ),
    );
    if (!theirs.ok) throw new Error(theirs.error);
    // A's owner, naming B from inside A, neither turns it off nor sees it.
    await as(owner, A, (tx, role) => turnOffMcpFor(tx, { workspaceId: B, role }));
    expect(await as(owner, A, (tx) => loadMcp(tx, B))).toMatchObject({ enabled: false, key: null });
    expect(await system.authenticateApiKey(theirs.token)).toMatchObject({
      workspaceId: B,
      mcpEnabled: true,
    });
    // Nor scopes A's MCP key to B's brand.
    expect(
      await as(owner, A, (tx, role) =>
        turnOnMcpFor(
          tx,
          { workspaceId: A, userId: owner, role },
          { scope: brandB, visibility: "shared" },
        ),
      ),
    ).toMatchObject({ ok: false, field: "scope" });
  });
});
