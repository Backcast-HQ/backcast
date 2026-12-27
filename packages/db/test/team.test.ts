// A workspace's people: members see each other only inside their workspace, a workspace always
// keeps an owner, and an invitation link joins only the address it was made for, once.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AlreadyMemberError,
  connect,
  createInvitation,
  invitationsSince,
  openInvitation,
  reissueInvitation,
  setInvitationEmailed,
  LastOwnerError,
  listInvitations,
  listMembers,
  memberships,
  removeMember,
  revokeInvitation,
  setMemberRole,
  systemDatabase,
  users,
  withMember,
  workspaces,
  type Connection,
  type ScopedTx,
  type SystemDatabase,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const owner = randomUUID(); // owner of A
const admin = randomUUID(); // admin of A
const outsider = randomUUID(); // member of B only
const newcomer = randomUUID(); // member of nothing yet

describe.runIf(adminUrl)("team", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let system: SystemDatabase;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(A, fn);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_team");
    conn = connect(db.appUrl, { max: 4 });
    system = systemDatabase(db.systemUrl);
    for (const [id, email, name] of [
      [owner, "owner@example.com", "Olive"],
      [admin, "admin@example.com", "Ada"],
      [outsider, "outsider@example.com", "Otto"],
      [newcomer, "new@example.com", "Nia"],
    ] as const) {
      await conn.tenant.withUser(id, (tx) => tx.insert(users).values({ id, email, name }));
    }
    await inA(async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "Alpha", slug: "team-alpha" });
      await tx.insert(memberships).values([
        { workspaceId: A, userId: owner, role: "owner" },
        { workspaceId: A, userId: admin, role: "admin" },
      ]);
    });
    await conn.tenant.withWorkspace(B, async (tx) => {
      await tx.insert(workspaces).values({ id: B, name: "Beta", slug: "team-beta" });
      await tx.insert(memberships).values({ workspaceId: B, userId: outsider, role: "owner" });
    });
  }, 120_000);

  afterAll(async () => {
    await system?.close();
    await conn?.close();
    await db?.drop();
  });

  it("lists a workspace's members, owners first, and no one from another workspace", async () => {
    const members = await withMember(conn.tenant, admin, A, (tx) => listMembers(tx));
    expect(members.map((m) => [m.name, m.email, m.role])).toEqual([
      ["Olive", "owner@example.com", "owner"],
      ["Ada", "admin@example.com", "admin"],
    ]);
    // Outside a workspace, a user still sees only themselves.
    const seen = await conn.tenant.withUser(admin, (tx) => tx.select().from(users));
    expect(seen.map((u) => u.id)).toEqual([admin]);
  });

  it("keeps at least one owner", async () => {
    await expect(inA((tx) => setMemberRole(tx, owner, "admin"))).rejects.toThrow(LastOwnerError);
    await expect(inA((tx) => removeMember(tx, owner))).rejects.toThrow(LastOwnerError);
    // With a second owner, the first can step down.
    expect(await inA((tx) => setMemberRole(tx, admin, "owner"))).toBe(true);
    expect(await inA((tx) => setMemberRole(tx, owner, "admin"))).toBe(true);
    await expect(inA((tx) => removeMember(tx, admin))).rejects.toThrow(LastOwnerError);
    // Back as it was.
    await inA((tx) => setMemberRole(tx, owner, "owner"));
    await inA((tx) => setMemberRole(tx, admin, "admin"));
    expect(await inA((tx) => setMemberRole(tx, outsider, "admin"))).toBe(false);
  });

  it("revokes the invitations of someone who may no longer invite", async () => {
    const invite = (email: string, invitedBy: string) =>
      inA((tx) => createInvitation(tx, { workspaceId: A, email, role: "admin", invitedBy }));
    // An admin asks in a second address of their own, and is then made a member.
    const own = await invite("ada.again@example.com", admin);
    const owners = await invite("someone@example.com", owner);
    expect(await inA((tx) => setMemberRole(tx, admin, "owner"))).toBe(true);
    const open = () => inA(async (tx) => (await listInvitations(tx)).map((i) => i.email).sort());
    expect(await open()).toEqual(["ada.again@example.com", "someone@example.com"]);
    expect(await inA((tx) => setMemberRole(tx, admin, "member"))).toBe(true);
    expect(await open()).toEqual(["someone@example.com"]);
    expect(
      await system.acceptInvitation(own.token, { id: outsider, email: "ada.again@example.com" }),
    ).toEqual({ ok: false, reason: "revoked" });
    // Back as it was.
    await inA((tx) => setMemberRole(tx, admin, "admin"));
    await inA((tx) => revokeInvitation(tx, owners.id));
  });

  it("invites by address, once per address, and never someone already in", async () => {
    await expect(
      inA((tx) =>
        createInvitation(tx, {
          workspaceId: A,
          email: "Admin@Example.com",
          role: "member",
          invitedBy: owner,
        }),
      ),
    ).rejects.toThrow(AlreadyMemberError);
    const first = await inA((tx) =>
      createInvitation(tx, {
        workspaceId: A,
        email: " New@Example.com",
        role: "member",
        invitedBy: owner,
      }),
    );
    const second = await inA((tx) =>
      createInvitation(tx, {
        workspaceId: A,
        email: "new@example.com",
        role: "admin",
        invitedBy: admin,
      }),
    );
    const open = await inA((tx) => listInvitations(tx));
    expect(open.map((i) => [i.id, i.email, i.role, i.expired])).toEqual([
      [second.id, "new@example.com", "admin", false],
    ]);
    // The first link was replaced.
    expect(await system.invitationByToken(first.token)).toMatchObject({ state: "revoked" });
    // Workspace B sees none of A's invitations.
    expect(await conn.tenant.withWorkspace(B, (tx) => listInvitations(tx))).toEqual([]);
    // Only emailed invitations count toward the caps, revoked ones included; none toward B's.
    const hourAgo = new Date(Date.now() - 3_600_000);
    expect(await inA((tx) => invitationsSince(tx, hourAgo))).toBe(0);
    await inA((tx) => setInvitationEmailed(tx, first.id, { at: new Date(), by: owner }));
    await inA((tx) => setInvitationEmailed(tx, second.id, { at: new Date(), by: admin }));
    expect(await inA((tx) => invitationsSince(tx, hourAgo))).toBe(2);
    expect(await inA((tx) => invitationsSince(tx, new Date(Date.now() + 60_000)))).toBe(0);
    expect(await conn.tenant.withWorkspace(B, (tx) => invitationsSince(tx, hourAgo))).toBe(0);
    // Across the install, and by person: one each from owner and admin.
    expect(await system.invitationsSince(hourAgo, owner)).toEqual({ all: 2, byUser: 1 });
    expect(await system.invitationsSince(hourAgo, admin)).toEqual({ all: 2, byUser: 1 });
    expect(await system.invitationsSince(hourAgo, outsider)).toEqual({ all: 2, byUser: 0 });
    expect(await inA((tx) => revokeInvitation(tx, second.id))).toBe(true);
    expect(await inA((tx) => revokeInvitation(tx, second.id))).toBe(false);
  });

  it("counts an invitation being made at the same time, so a cap can't be raced past", async () => {
    const hourAgo = new Date(Date.now() - 3_600_000);
    const before = await inA((tx) => invitationsSince(tx, hourAgo));
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let counted!: () => void;
    const first = new Promise<void>((r) => (counted = r));
    const one = inA(async (tx) => {
      await invitationsSince(tx, hourAgo);
      counted();
      await held; // still inside the transaction, lock held
      const made = await createInvitation(tx, {
        workspaceId: A,
        email: "race-1@example.com",
        role: "member",
        invitedBy: owner,
      });
      await setInvitationEmailed(tx, made.id, { at: new Date(), by: owner });
      return made;
    });
    await first;
    // The second, even in another workspace, waits for the first to commit; then A's count sees it.
    const other = conn.tenant.withWorkspace(B, (tx) => invitationsSince(tx, hourAgo));
    const two = inA((tx) => invitationsSince(tx, hourAgo));
    await new Promise((r) => setTimeout(r, 100));
    release();
    const made = await one;
    await other;
    expect(await two).toBe(before + 1);
    // A send that failed gives its slot back.
    await inA((tx) => setInvitationEmailed(tx, made.id, null));
    expect(await inA((tx) => invitationsSince(tx, hourAgo))).toBe(before);
    await inA((tx) => revokeInvitation(tx, made.id));
  });

  it("joins only the invited address, once, before the link expires", async () => {
    const { token } = await inA((tx) =>
      createInvitation(tx, {
        workspaceId: A,
        email: "new@example.com",
        role: "member",
        invitedBy: owner,
      }),
    );
    expect(await system.invitationByToken(token)).toEqual({
      workspaceId: A,
      workspaceName: "Alpha",
      workspaceSlug: "team-alpha",
      email: "new@example.com",
      role: "member",
      allBrands: true,
      state: "open",
    });
    expect(await system.invitationByToken("not-a-token")).toBeNull();
    expect(
      await system.acceptInvitation(token, { id: outsider, email: "outsider@example.com" }),
    ).toEqual({
      ok: false,
      reason: "wrong_email",
    });
    const later = new Date(Date.now() + 8 * 86_400_000);
    expect(
      await system.acceptInvitation(token, { id: newcomer, email: "new@example.com" }, later),
    ).toEqual({
      ok: false,
      reason: "expired",
    });
    const [a, b] = await Promise.all([
      system.acceptInvitation(token, { id: newcomer, email: "NEW@example.com" }),
      system.acceptInvitation(token, { id: newcomer, email: "new@example.com" }),
    ]);
    expect([a, b]).toContainEqual({ ok: true, workspaceSlug: "team-alpha" });
    expect([a, b]).toContainEqual({ ok: false, reason: "accepted" });
    const members = await inA((tx) => listMembers(tx));
    expect(members.find((m) => m.userId === newcomer)?.role).toBe("member");
    expect(await inA((tx) => listInvitations(tx))).toEqual([]);
    // And now they can be taken out again.
    expect(await inA((tx) => removeMember(tx, newcomer))).toEqual({
      apiKeys: 0,
      shareLinks: 0,
      invitations: 0,
    });
    expect(await inA((tx) => removeMember(tx, newcomer))).toBeNull();
  });

  it("resends an open invitation with a new link, only inside its own workspace", async () => {
    const made = await inA((tx) =>
      createInvitation(tx, {
        workspaceId: A,
        email: "again@example.com",
        role: "admin",
        invitedBy: owner,
      }),
    );
    expect(await inA((tx) => openInvitation(tx, made.id))).toEqual({
      id: made.id,
      email: "again@example.com",
      role: "admin",
      workspaceName: "Alpha",
      workspaceSlug: "team-alpha",
      inviterName: "Olive",
    });
    // Another workspace can neither see it nor reissue it.
    const inB = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(B, fn);
    expect(await inB((tx) => openInvitation(tx, made.id))).toBeNull();
    expect(await inB((tx) => reissueInvitation(tx, made.id))).toBeNull();
    expect(await system.invitationByToken(made.token)).toMatchObject({ state: "open" });

    const now = new Date();
    const hourAgo = new Date(now.getTime() - 3_600_000);
    const before = await inA((tx) => invitationsSince(tx, hourAgo));
    const byOwner = (await system.invitationsSince(hourAgo, owner)).byUser;
    const fresh = await inA((tx) => reissueInvitation(tx, made.id, now));
    expect(fresh?.id).not.toBe(made.id);
    expect(fresh?.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(fresh?.expiresAt.getTime()).toBe(now.getTime() + 7 * 86_400_000);
    // The old invitation is replaced: its link stops working, and the new one opens an invitation
    // for the same address, role and inviter, counted as emailed by no member.
    expect(await system.invitationByToken(made.token)).toMatchObject({ state: "revoked" });
    expect(await system.invitationByToken(fresh?.token ?? "")).toMatchObject({
      email: "again@example.com",
      role: "admin",
      state: "open",
    });
    expect(await inA((tx) => openInvitation(tx, made.id))).toBeNull();
    expect(await inA((tx) => openInvitation(tx, fresh?.id ?? ""))).toMatchObject({
      inviterName: "Olive",
    });
    expect(await inA((tx) => invitationsSince(tx, hourAgo))).toBe(before + 1);
    // Every resend counts, of the same invitation too.
    const again = await inA((tx) => reissueInvitation(tx, fresh?.id ?? ""));
    expect(await inA((tx) => invitationsSince(tx, hourAgo))).toBe(before + 2);
    expect((await system.invitationsSince(hourAgo, owner)).byUser).toBe(byOwner);
    // Once the address has joined, there's nothing to resend, and the invitation is left alone.
    const joined = await inA((tx) =>
      createInvitation(tx, {
        workspaceId: A,
        email: "outsider@example.com",
        role: "member",
        invitedBy: owner,
      }),
    );
    await inA((tx) =>
      tx.insert(memberships).values({ workspaceId: A, userId: outsider, role: "member" }),
    );
    expect(await inA((tx) => reissueInvitation(tx, joined.id))).toBeNull();
    expect(await system.invitationByToken(joined.token)).toMatchObject({ state: "open" });

    // A revoked invitation isn't open: nothing to resend.
    const latest = again?.id ?? "";
    await inA((tx) => revokeInvitation(tx, latest));
    expect(await inA((tx) => openInvitation(tx, latest))).toBeNull();
    expect(await inA((tx) => reissueInvitation(tx, latest))).toBeNull();
  });
});
