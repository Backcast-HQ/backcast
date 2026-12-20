// The membership gate (ADR 0001): a person sees only the workspaces they belong to, and opening
// any other workspace fails before its data is read.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addMember,
  brands,
  connect,
  getBrand,
  getCallRailLeads,
  getLeadEvents,
  listBrands,
  memberships,
  NotAMemberError,
  setCallRailLeads,
  setLeadEvents,
  updateBrand,
  users,
  withMember,
  workspaceExists,
  workspaces,
  workspacesForUser,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const owner = randomUUID(); // member of A only
const other = randomUUID(); // member of B only
const stranger = randomUUID(); // member of nothing
const brandA1 = randomUUID();
const brandA2 = randomUUID();
const archivedA = randomUUID();
const brandB = randomUUID();

const brand = (workspaceId: string, id: string, name: string, archived = false) => ({
  workspaceId,
  id,
  name,
  reportingTimeZone: "America/New_York",
  reportingCurrency: "USD",
  ...(archived ? { archivedAt: new Date() } : {}),
});

describe.runIf(adminUrl)("members", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_members");
    conn = connect(db.appUrl, { max: 4 });
    for (const [id, email] of [
      [owner, "owner@example.com"],
      [other, "other@example.com"],
      [stranger, "stranger@example.com"],
    ] as const) {
      await conn.tenant.withUser(id, (tx) => tx.insert(users).values({ id, email }));
    }
    await conn.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "Alpha", slug: "alpha" });
      await tx
        .insert(brands)
        .values([
          brand(A, brandA1, "Zephyr"),
          brand(A, brandA2, "Aster"),
          brand(A, archivedA, "Old", true),
        ]);
      await tx.insert(memberships).values({ workspaceId: A, userId: owner, role: "owner" });
    });
    await conn.tenant.withWorkspace(B, async (tx) => {
      await tx.insert(workspaces).values({ id: B, name: "Bravo", slug: "bravo" });
      await tx.insert(brands).values(brand(B, brandB, "Bravo store"));
      await tx.insert(memberships).values({ workspaceId: B, userId: other, role: "member" });
    });
  });

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("lists only the workspaces a user belongs to", async () => {
    expect(await workspacesForUser(conn.tenant, owner)).toEqual([
      { id: A, name: "Alpha", slug: "alpha", role: "owner", deleteAfter: null },
    ]);
    expect(await workspacesForUser(conn.tenant, other)).toEqual([
      { id: B, name: "Bravo", slug: "bravo", role: "member", deleteAfter: null },
    ]);
    expect(await workspacesForUser(conn.tenant, stranger)).toEqual([]);
  });

  it("opens a workspace for a member, with their role", async () => {
    const role = await withMember(conn.tenant, owner, A, async (_tx, r) => r);
    expect(role).toBe("owner");
  });

  it("refuses a workspace the user doesn't belong to, before running anything", async () => {
    let ran = false;
    const attempt = withMember(conn.tenant, owner, B, async () => {
      ran = true;
    });
    await expect(attempt).rejects.toBeInstanceOf(NotAMemberError);
    expect(ran).toBe(false);
    await expect(withMember(conn.tenant, stranger, A, async () => 1)).rejects.toBeInstanceOf(
      NotAMemberError,
    );
  });

  it("shows only this workspace's memberships inside it, even for a member of several", async () => {
    const C = randomUUID();
    await conn.tenant.withWorkspace(C, async (tx) => {
      await tx.insert(workspaces).values({ id: C, name: "Charlie", slug: "charlie" });
      await tx.insert(memberships).values({ workspaceId: C, userId: other, role: "owner" });
    });
    const seen = await withMember(conn.tenant, other, B, (tx) =>
      tx.select({ workspaceId: memberships.workspaceId }).from(memberships),
    );
    expect(seen).toEqual([{ workspaceId: B }]);
  });

  it("lists a workspace's live brands by name, and none of another's", async () => {
    const seen = await withMember(conn.tenant, owner, A, (tx) => listBrands(tx));
    expect(seen.map((c) => c.name)).toEqual(["Aster", "Zephyr"]);
    const theirs = await withMember(conn.tenant, other, B, (tx) => listBrands(tx));
    expect(theirs.map((c) => c.id)).toEqual([brandB]);
  });

  it("finds a brand only in its own workspace", async () => {
    const found = await withMember(conn.tenant, owner, A, (tx) => getBrand(tx, brandA1));
    expect(found).toEqual({
      id: brandA1,
      name: "Zephyr",
      reportingCurrency: "USD",
      reportingTimeZone: "America/New_York",
      businessType: "online_store",
      accentColor: null,
      logoBackground: null,
      logo: null,
    });
    // B's brand id, asked for inside A: RLS hides it.
    expect(await withMember(conn.tenant, owner, A, (tx) => getBrand(tx, brandB))).toBeNull();
    expect(await withMember(conn.tenant, owner, A, (tx) => getBrand(tx, archivedA))).toBeNull();
  });

  it("changes a brand's name and kind of business, only in its own workspace", async () => {
    const saved = await withMember(conn.tenant, owner, A, (tx) =>
      updateBrand(tx, brandA1, { name: "Zephyr Co", businessType: "lead_generation" }),
    );
    expect(saved).toMatchObject({
      id: brandA1,
      name: "Zephyr Co",
      businessType: "lead_generation",
    });
    // B's brand, and an archived one, can't be changed from A: nothing is found, nothing written.
    expect(
      await withMember(conn.tenant, owner, A, (tx) => updateBrand(tx, brandB, { name: "Taken" })),
    ).toBeNull();
    expect(
      await withMember(conn.tenant, owner, A, (tx) => updateBrand(tx, archivedA, { name: "Back" })),
    ).toBeNull();
    const theirs = await withMember(conn.tenant, other, B, (tx) => getBrand(tx, brandB));
    expect(theirs?.name).not.toBe("Taken");
    // Put it back for the tests that read it.
    await withMember(conn.tenant, owner, A, (tx) =>
      updateBrand(tx, brandA1, { name: "Zephyr", businessType: "online_store" }),
    );
  });

  it("sets and clears a brand's theme, only in its own workspace", async () => {
    const saved = await withMember(conn.tenant, owner, A, (tx) =>
      updateBrand(tx, brandA1, { accentColor: "#3b3f8f", logoBackground: "#16302a" }),
    );
    expect(saved).toMatchObject({ accentColor: "#3b3f8f", logoBackground: "#16302a" });
    const listed = await withMember(conn.tenant, owner, A, (tx) => listBrands(tx));
    expect(listed.find((b) => b.id === brandA1)?.accentColor).toBe("#3b3f8f");
    // Another workspace's brand, from inside A: nothing changes.
    expect(
      await withMember(conn.tenant, owner, A, (tx) =>
        updateBrand(tx, brandB, { accentColor: "#5e2f6e" }),
      ),
    ).toBeNull();
    const theirs = await withMember(conn.tenant, other, B, (tx) => getBrand(tx, brandB));
    expect(theirs?.accentColor).toBeNull();
    const cleared = await withMember(conn.tenant, owner, A, (tx) =>
      updateBrand(tx, brandA1, { accentColor: null, logoBackground: null }),
    );
    expect(cleared).toMatchObject({ accentColor: null, logoBackground: null });
  });

  it("refuses a kind of business the column doesn't know", async () => {
    await expect(
      withMember(conn.tenant, owner, A, (tx) =>
        // @ts-expect-error: the database's check is the last line of defense.
        updateBrand(tx, brandA1, { businessType: "marketplace" }),
      ),
    ).rejects.toThrow();
  });

  it("keeps a brand's lead events sorted and once each, only in its own workspace", async () => {
    const inA = <T>(fn: Parameters<typeof withMember<T>>[3]) =>
      withMember(conn.tenant, owner, A, fn);
    expect(await inA((tx) => getLeadEvents(tx, brandA1))).toEqual([]);
    expect(
      await inA((tx) => setLeadEvents(tx, brandA1, ["form_submit", "call_click", "form_submit"])),
    ).toBe(true);
    expect(await inA((tx) => getLeadEvents(tx, brandA1))).toEqual(["call_click", "form_submit"]);
    // Another workspace's brand can't be read or changed from A.
    expect(await inA((tx) => setLeadEvents(tx, brandB, ["form_submit"]))).toBe(false);
    expect(await inA((tx) => getLeadEvents(tx, brandB))).toBeNull();
    expect(await withMember(conn.tenant, other, B, (tx) => getLeadEvents(tx, brandB))).toEqual([]);
    await inA((tx) => setLeadEvents(tx, brandA1, []));
  });

  it("keeps a brand's CallRail lead choices, none by default, only in its own workspace", async () => {
    const inA = <T>(fn: Parameters<typeof withMember<T>>[3]) =>
      withMember(conn.tenant, owner, A, fn);
    expect(await inA((tx) => getCallRailLeads(tx, brandA1))).toEqual({
      calls: "none",
      forms: "none",
    });
    const choice = { calls: "qualified_calls", forms: "first_time_submissions" } as const;
    expect(await inA((tx) => setCallRailLeads(tx, brandA1, choice))).toBe(true);
    expect(await inA((tx) => getCallRailLeads(tx, brandA1))).toEqual(choice);
    // Another workspace's brand, or an archived one, can't be read or changed from A.
    expect(await inA((tx) => setCallRailLeads(tx, brandB, choice))).toBe(false);
    expect(await inA((tx) => getCallRailLeads(tx, brandB))).toBeNull();
    expect(await inA((tx) => setCallRailLeads(tx, archivedA, choice))).toBe(false);
    expect(await withMember(conn.tenant, other, B, (tx) => getCallRailLeads(tx, brandB))).toEqual({
      calls: "none",
      forms: "none",
    });
    await inA((tx) => setCallRailLeads(tx, brandA1, { calls: "none", forms: "none" }));
  });

  it("refuses a lead event GA4 couldn't have named", async () => {
    for (const bad of ["form submit", "1st_event", "a".repeat(41), ""]) {
      await expect(
        withMember(conn.tenant, owner, A, (tx) => setLeadEvents(tx, brandA1, [bad])),
        bad,
      ).rejects.toThrow();
    }
  });

  it("tells whether a workspace exists", async () => {
    expect(await workspaceExists(conn.tenant, A)).toBe(true);
    expect(await workspaceExists(conn.tenant, randomUUID())).toBe(false);
  });

  it("adds a member once, keeping the first role", async () => {
    await conn.tenant.withWorkspace(B, async (tx) => {
      await addMember(tx, B, stranger, "member");
      await addMember(tx, B, stranger, "owner");
    });
    expect(await workspacesForUser(conn.tenant, stranger)).toEqual([
      { id: B, name: "Bravo", slug: "bravo", role: "member", deleteAfter: null },
    ]);
  });

  it("can't add a member to another workspace from inside one", async () => {
    await expect(
      conn.tenant.withWorkspace(A, (tx) => addMember(tx, B, owner, "owner")),
    ).rejects.toThrow();
  });
});
