// Members held to some of a workspace's brands (ADR 0060): what withMember lets them read, how a
// scope is given, invited and changed, and what a change revokes. brand-scope-policies.test.ts
// checks the policy on every table; this goes through the helpers the app uses.
import { randomBytes, randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  adCampaignDaily,
  apiKeys,
  brands,
  connect,
  connections,
  createApiKey,
  createConversation,
  createInvitation,
  getBrand,
  getMembership,
  hashSecret,
  invitationBrands,
  invitations,
  LastOwnerError,
  listAuditEvents,
  listBrands,
  listConversations,
  listInvitations,
  listMembers,
  membershipBrands,
  memberships,
  NotAMemberError,
  recordAudit,
  reissueInvitation,
  removeMember,
  ScopeError,
  setMemberAccess,
  setMemberRole,
  shareLinks,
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
const [acorn, birch, cedar, elsewhere] = Array.from({ length: 4 }, () => randomUUID()) as [
  string,
  string,
  string,
  string,
];
const owner = randomUUID();
const admin = randomUUID();
const everywhere = randomUUID(); // a member with every brand
const scoped = randomUUID(); // a member held to Acorn
const other = randomUUID(); // a member held to Birch
const connectionOf = new Map([acorn, birch, cedar].map((b) => [b, randomUUID()]));

let links = 0;
async function link(tx: ScopedTx, brandId: string, createdBy: string): Promise<string> {
  const linkId = `scope${String(++links).padStart(11, "0")}`;
  await tx.insert(shareLinks).values({
    workspaceId: A,
    linkId,
    brandId,
    viewKind: "brand_report",
    viewId: brandId,
    secretHash: hashSecret(randomBytes(32).toString("base64url")),
    tokenSealed: "not-used-here",
    createdBy,
  });
  return linkId;
}

describe.runIf(adminUrl)("brand scopes", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let system: SystemDatabase;
  /** As a process acting for the workspace: every brand. */
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(A, fn);
  const as = <T>(user: string, fn: (tx: ScopedTx) => Promise<T>) =>
    withMember(conn.tenant, user, A, fn);
  const brandNames = (user: string) => as(user, async (tx) => (await listBrands(tx)).map(byName));
  const byName = (b: { name: string }) => b.name;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_brand_scopes");
    conn = connect(db.appUrl, { max: 6 });
    system = systemDatabase(db.systemUrl);
    for (const [id, name] of [
      [owner, "Olive"],
      [admin, "Ada"],
      [everywhere, "Eve"],
      [scoped, "Sam"],
      [other, "Otis"],
    ] as const) {
      const email = `${name.toLowerCase()}@example.com`;
      await conn.tenant.withUser(id, (tx) => tx.insert(users).values({ id, email, name }));
    }
    const brand = (workspaceId: string, id: string, name: string) => ({
      workspaceId,
      id,
      name,
      reportingTimeZone: "UTC",
      reportingCurrency: "USD",
    });
    await inA(async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "Alpha", slug: "scopes-alpha" });
      await tx
        .insert(brands)
        .values([brand(A, acorn, "Acorn"), brand(A, birch, "Birch"), brand(A, cedar, "Cedar")]);
      await tx.insert(memberships).values([
        { workspaceId: A, userId: owner, role: "owner" },
        { workspaceId: A, userId: admin, role: "admin" },
        { workspaceId: A, userId: everywhere, role: "member" },
        { workspaceId: A, userId: scoped, role: "member" },
        { workspaceId: A, userId: other, role: "member" },
      ]);
      for (const [brandId, id] of connectionOf) {
        await tx.insert(connections).values({
          workspaceId: A,
          id,
          brandId,
          provider: "google-ads",
          externalAccountId: id,
          name: "ads",
        });
      }
    });
    await conn.tenant.withWorkspace(B, async (tx) => {
      await tx.insert(workspaces).values({ id: B, name: "Beta", slug: "scopes-beta" });
      await tx.insert(brands).values(brand(B, elsewhere, "Elsewhere"));
      await tx.insert(memberships).values({ workspaceId: B, userId: scoped, role: "owner" });
    });
  }, 120_000);

  afterAll(async () => {
    await system?.close();
    await conn?.close();
    await db?.drop();
  });

  beforeEach(async () => {
    await inA(async (tx) => {
      await setMemberAccess(tx, scoped, { role: "member", brandIds: [acorn] });
      await setMemberAccess(tx, other, { role: "member", brandIds: [birch] });
    });
  });

  it("lists and opens only the brands someone is held to", async () => {
    expect(await brandNames(scoped)).toEqual(["Acorn"]);
    expect(await brandNames(other)).toEqual(["Birch"]);
    for (const user of [owner, admin, everywhere]) {
      expect(await brandNames(user)).toEqual(["Acorn", "Birch", "Cedar"]);
    }
    await as(scoped, async (tx) => {
      expect((await getBrand(tx, acorn))?.name).toBe("Acorn");
      expect(await getBrand(tx, birch)).toBeNull();
      expect(await getBrand(tx, elsewhere)).toBeNull();
      const seen = await tx.select({ brandId: connections.brandId }).from(connections);
      expect(seen).toEqual([{ brandId: acorn }]);
    });
    // Their membership of another workspace is its own.
    const inB = await withMember(conn.tenant, scoped, B, (tx) => listBrands(tx));
    expect(inB.map(byName)).toEqual(["Elsewhere"]);
  });

  it("gives an empty list no brands, and a deleted brand leaves the list", async () => {
    await inA((tx) => setMemberAccess(tx, scoped, { role: "member", brandIds: [] }));
    expect(await brandNames(scoped)).toEqual([]);
    const passing = randomUUID();
    await inA(async (tx) => {
      await tx.insert(brands).values({
        workspaceId: A,
        id: passing,
        name: "Passing",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      });
      await setMemberAccess(tx, scoped, { role: "member", brandIds: [passing] });
    });
    expect(await brandNames(scoped)).toEqual(["Passing"]);
    await inA((tx) => tx.delete(brands).where(eq(brands.id, passing)));
    expect(await brandNames(scoped)).toEqual([]);
    const [row] = await inA((tx) =>
      tx.select().from(memberships).where(eq(memberships.userId, scoped)),
    );
    expect(row?.allBrands).toBe(false);
  });

  it("holds an archived brand like any other, until it's left out", async () => {
    const mine = async () => {
      const me = (await inA((tx) => listMembers(tx))).find((m) => m.userId === scoped);
      return me?.brands?.map((b) => [b.name, b.archived]);
    };
    await inA(async (tx) => {
      await setMemberAccess(tx, scoped, { role: "member", brandIds: [acorn, cedar] });
      await tx.update(brands).set({ archivedAt: new Date() }).where(eq(brands.id, cedar));
    });
    try {
      expect(await brandNames(scoped)).toEqual(["Acorn"]);
      expect(await mine()).toEqual([
        ["Acorn", false],
        ["Cedar", true],
      ]);
      // A change of role alone keeps it; a choice of brands without it takes it away.
      await inA((tx) => setMemberRole(tx, scoped, "member"));
      expect(await mine()).toHaveLength(2);
      await inA((tx) => setMemberAccess(tx, scoped, { role: "member", brandIds: [acorn] }));
      expect(await mine()).toEqual([["Acorn", false]]);
    } finally {
      await inA((tx) => tx.update(brands).set({ archivedAt: null }).where(eq(brands.id, cedar)));
    }
    expect(await brandNames(scoped)).toEqual(["Acorn"]);
  });

  it("reads no brand in a member's transaction whose scope went missing", async () => {
    await as(everywhere, async (tx) => {
      expect(await listBrands(tx)).toHaveLength(3);
      await tx.execute(sql`select set_config('app.brand_ids', '', true)`);
      expect(await listBrands(tx)).toEqual([]);
    });
    // The setting ends with its transaction: the worker's next one on the pool sees everything.
    expect(await inA((tx) => listBrands(tx))).toHaveLength(3);
    // Not a member at all: refused, and with withMembership alone, no brand.
    await expect(withMember(conn.tenant, everywhere, B, (tx) => listBrands(tx))).rejects.toThrow(
      NotAMemberError,
    );
    await conn.tenant.withMembership(B, everywhere, async (tx, member) => {
      expect(member).toBeNull();
      expect(await listBrands(tx)).toEqual([]);
    });
  });

  it("names only people with every brand, or who share one, and only the shared brands", async () => {
    const people = await as(scoped, (tx) => listMembers(tx));
    expect(people.map((m) => m.name)).toEqual(["Olive", "Ada", "Eve", "Sam"]);
    // Their account rows too, which the list joins.
    const accounts = await as(scoped, (tx) => tx.select({ name: users.name }).from(users));
    expect(accounts.map((u) => u.name)).not.toContain("Otis");
    await inA((tx) => setMemberAccess(tx, other, { role: "member", brandIds: [acorn, birch] }));
    const shared = await as(scoped, (tx) => listMembers(tx));
    expect(shared.find((m) => m.name === "Otis")?.brands?.map(byName)).toEqual(["Acorn"]);
    // Someone with every brand sees everyone's.
    const all = await as(admin, (tx) => listMembers(tx));
    expect(all.map((m) => [m.name, m.brands?.map(byName) ?? null])).toEqual([
      ["Olive", null],
      ["Ada", null],
      ["Eve", null],
      ["Otis", ["Acorn", "Birch"]],
      ["Sam", ["Acorn"]],
    ]);
  });

  it("keeps a person's conversations about a brand they lost, hidden until it's back", async () => {
    const mine = <T>(fn: (tx: ScopedTx) => Promise<T>) =>
      conn.tenant.withWorkspaceUser(A, scoped, fn);
    await mine((tx) => createConversation(tx, A, scoped, acorn, "Acorn's spend"));
    expect(await mine((tx) => listConversations(tx, A, scoped, acorn))).toHaveLength(1);
    // Never about a brand they can't open.
    await expect(
      mine((tx) => createConversation(tx, A, scoped, birch, "Birch's spend")),
    ).rejects.toThrow();
    await inA((tx) => setMemberAccess(tx, scoped, { role: "member", brandIds: [birch] }));
    expect(await mine((tx) => listConversations(tx, A, scoped, acorn))).toEqual([]);
    await inA((tx) => setMemberAccess(tx, scoped, { role: "member", brandIds: null }));
    expect(await mine((tx) => listConversations(tx, A, scoped, acorn))).toHaveLength(1);
  });

  it("gives owners and admins every brand, whatever they had", async () => {
    await inA(async (tx) => {
      for (const role of ["owner", "admin"] as const) {
        await expect(setMemberAccess(tx, scoped, { role, brandIds: [acorn] })).rejects.toThrow(
          ScopeError,
        );
      }
      await setMemberRole(tx, scoped, "admin");
      expect(
        await tx.select().from(membershipBrands).where(eq(membershipBrands.userId, scoped)),
      ).toEqual([]);
    });
    expect(await brandNames(scoped)).toHaveLength(3);
    // A change of role alone leaves the brands: an admin stepping down has every one.
    await inA((tx) => setMemberRole(tx, scoped, "member"));
    expect(await brandNames(scoped)).toHaveLength(3);
    await inA((tx) => setMemberRole(tx, other, "member"));
    expect(await brandNames(other)).toEqual(["Birch"]);
  });

  it("won't hold the last owner to some brands, or anyone to another workspace's", async () => {
    await expect(
      inA((tx) => setMemberAccess(tx, owner, { role: "member", brandIds: [acorn] })),
    ).rejects.toThrow(LastOwnerError);
    await expect(
      inA((tx) => setMemberAccess(tx, scoped, { role: "member", brandIds: [elsewhere] })),
    ).rejects.toThrow();
    expect(await brandNames(scoped)).toEqual(["Acorn"]);
    // Nor someone from another workspace, or no one.
    expect(
      await inA((tx) => setMemberAccess(tx, randomUUID(), { role: "member", brandIds: [] })),
    ).toBeNull();
  });

  it("revokes what someone made that reads past their new brands, and nothing else", async () => {
    await inA((tx) => setMemberAccess(tx, scoped, { role: "admin", brandIds: null }));
    const made = await inA(async (tx) => ({
      every: (await createApiKey(tx, A, { name: "every", brandId: null, createdBy: scoped })).keyId,
      lost: (await createApiKey(tx, A, { name: "lost", brandId: birch, createdBy: scoped })).keyId,
      kept: (await createApiKey(tx, A, { name: "kept", brandId: acorn, createdBy: scoped })).keyId,
      theirs: (await createApiKey(tx, A, { name: "theirs", brandId: null, createdBy: admin }))
        .keyId,
      lostLink: await link(tx, birch, scoped),
      keptLink: await link(tx, acorn, scoped),
      invitation: await createInvitation(tx, {
        workspaceId: A,
        email: "guest@example.com",
        role: "admin",
        invitedBy: scoped,
      }),
    }));
    // A member with every brand already reads all of it: only the invitation goes, as they can't
    // invite any more.
    expect(
      await inA((tx) => setMemberAccess(tx, scoped, { role: "member", brandIds: null })),
    ).toEqual({ apiKeys: 0, shareLinks: 0, invitations: 1 });
    expect(
      await inA((tx) => setMemberAccess(tx, scoped, { role: "member", brandIds: [acorn] })),
    ).toEqual({ apiKeys: 2, shareLinks: 1, invitations: 0 });
    const live = await inA(async (tx) => ({
      keys: (await tx.select().from(apiKeys)).filter((k) => !k.revokedAt).map((k) => k.keyId),
      links: (await tx.select().from(shareLinks)).filter((l) => !l.revokedAt).map((l) => l.linkId),
    }));
    expect(live.keys.sort()).toEqual([made.kept, made.theirs].sort());
    expect(live.links).toEqual([made.keptLink]);
    expect((await system.invitationByToken(made.invitation.token))?.state).toBe("revoked");
    // They see the key and link of their brand, and no other's.
    await as(scoped, async (tx) => {
      expect((await tx.select().from(apiKeys)).map((k) => k.keyId)).toEqual([made.kept]);
      expect((await tx.select().from(shareLinks)).map((l) => l.linkId)).toEqual([made.keptLink]);
    });
    // With no brands left, what's left goes too.
    expect(
      await inA((tx) => setMemberAccess(tx, scoped, { role: "member", brandIds: [] })),
    ).toEqual({ apiKeys: 1, shareLinks: 1, invitations: 0 });
  });

  describe("a change of access as something is being made", () => {
    // The change lands between the maker's role check and their insert, whose own foreign key lock
    // would otherwise do for `hold`.
    const makes: Record<string, (tx: ScopedTx) => Promise<unknown>> = {
      apiKeys: (tx) => createApiKey(tx, A, { name: "race", brandId: null, createdBy: scoped }),
      shareLinks: (tx) => link(tx, birch, scoped),
      invitations: (tx) =>
        createInvitation(tx, {
          workspaceId: A,
          email: "race@example.com",
          role: "admin",
          invitedBy: scoped,
        }),
    };
    const changes = {
      "held to one brand": (tx: ScopedTx) =>
        setMemberAccess(tx, scoped, { role: "member", brandIds: [acorn] }),
      removed: (tx: ScopedTx) => removeMember(tx, scoped),
    };
    for (const [what, make] of Object.entries(makes)) {
      for (const [how, change] of Object.entries(changes)) {
        it(`waits for one of their ${what}, then revokes it, when they're ${how}`, async () => {
          await inA(async (tx) => {
            await tx
              .insert(memberships)
              .values({ workspaceId: A, userId: scoped, role: "admin" })
              .onConflictDoNothing();
            await setMemberAccess(tx, scoped, { role: "admin", brandIds: null });
          });
          let checked = () => {};
          const passed = new Promise<void>((resolve) => (checked = resolve));
          let go = () => {};
          const held = new Promise<void>((resolve) => (go = resolve));
          const making = withMember(
            conn.tenant,
            scoped,
            A,
            async (tx, role) => {
              expect(role).toBe("admin");
              checked();
              await held;
              await make(tx);
            },
            { hold: true },
          );
          await passed;
          let changed = false;
          const changing = inA(change).then((r) => ((changed = true), r));
          await new Promise((r) => setTimeout(r, 150));
          const early = changed;
          go();
          await making;
          const revoked = await changing;
          await inA(async (tx) => {
            await tx
              .insert(memberships)
              .values({ workspaceId: A, userId: scoped, role: "member" })
              .onConflictDoNothing();
          });
          expect(early).toBe(false);
          expect(revoked).toMatchObject({ [what]: 1 });
        });
      }
    }

    it("refuses what's made after the change, by the role it left", async () => {
      await inA((tx) => setMemberAccess(tx, scoped, { role: "admin", brandIds: null }));
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      let locked = () => {};
      const changedIt = new Promise<void>((resolve) => (locked = resolve));
      const changing = inA(async (tx) => {
        await setMemberAccess(tx, scoped, { role: "member", brandIds: [acorn] });
        locked();
        await held;
      });
      await changedIt;
      const making = withMember(conn.tenant, scoped, A, async (_tx, role) => role, { hold: true });
      await new Promise((r) => setTimeout(r, 50));
      release();
      await changing;
      expect(await making).toBe("member");
    });
  });

  it("revokes an open invitation to someone's own address when they're removed or changed", async () => {
    const id = randomUUID();
    const email = "twice@example.com";
    await conn.tenant.withUser(id, (tx) => tx.insert(users).values({ id, email }));
    // As a race leaves it: invited as an admin while they were joining as less.
    const invited = async () => {
      const { token } = await inA((tx) =>
        createInvitation(tx, { workspaceId: A, email, role: "admin", invitedBy: owner }),
      );
      await inA(async (tx) => {
        await tx.insert(memberships).values({ workspaceId: A, userId: id, role: "member" });
        await tx.insert(membershipBrands).values({ workspaceId: A, userId: id, brandId: acorn });
        await tx.update(memberships).set({ allBrands: false }).where(eq(memberships.userId, id));
      });
      return token;
    };
    const state = async (token: string) => (await system.invitationByToken(token))?.state;
    const accept = (token: string) => system.acceptInvitation(token, { id, email });

    // Accepted while they're in, it's spent and changes nothing: not their role, nor their brands.
    const spent = await invited();
    await accept(spent);
    expect(await inA((tx) => getMembership(tx, id))).toEqual({ role: "member", brandIds: [acorn] });
    expect(await state(spent)).toBe("accepted");
    await inA((tx) => removeMember(tx, id));

    const changed = await invited();
    await inA((tx) => setMemberAccess(tx, id, { role: "member", brandIds: [birch] }));
    expect(await accept(changed)).toEqual({ ok: false, reason: "revoked" });
    await inA((tx) => removeMember(tx, id));

    const removed = await invited();
    await inA((tx) => removeMember(tx, id));
    expect(await accept(removed)).toEqual({ ok: false, reason: "revoked" });

    // Leaving too, though someone held to one brand sees no other invitation.
    const left = await invited();
    await as(id, async (tx) => {
      expect((await tx.select().from(invitations)).map((i) => i.email)).toContain(email);
      expect((await tx.select().from(invitations)).every((i) => i.email === email)).toBe(true);
      await removeMember(tx, id);
    });
    expect(await accept(left)).toEqual({ ok: false, reason: "revoked" });
    expect(await inA((tx) => getMembership(tx, id))).toBeNull();
  });

  it("revokes what an admin sent when they can't invite, even with every brand left", async () => {
    const again = await inA(async (tx) => {
      await setMemberAccess(tx, scoped, { role: "admin", brandIds: null });
      return createInvitation(tx, {
        workspaceId: A,
        email: "sam.again@example.com",
        role: "admin",
        invitedBy: scoped,
      });
    });
    expect(
      await inA((tx) => setMemberAccess(tx, scoped, { role: "member", brandIds: null })),
    ).toEqual({ apiKeys: 0, shareLinks: 0, invitations: 1 });
    expect((await system.invitationByToken(again.token))?.state).toBe("revoked");
  });

  it("carries the brands on an invitation, a resend, and into the membership", async () => {
    const invite = (role: "admin" | "member", brandIds: string[] | null, email: string) =>
      inA((tx) =>
        createInvitation(tx, { workspaceId: A, email, role, brandIds, invitedBy: owner }),
      );
    await expect(invite("admin", [acorn], "x@example.com")).rejects.toThrow(ScopeError);
    await expect(invite("member", [elsewhere], "x@example.com")).rejects.toThrow();
    const join = async (token: string, email: string) => {
      const id = randomUUID();
      await conn.tenant.withUser(id, (tx) => tx.insert(users).values({ id, email }));
      expect(await system.acceptInvitation(token, { id, email })).toMatchObject({ ok: true });
      return id;
    };

    const first = await invite("member", [acorn, cedar], "nia@example.com");
    expect(
      (await inA((tx) => listInvitations(tx))).find((i) => i.id === first.id)?.brands?.map(byName),
    ).toEqual(["Acorn", "Cedar"]);
    const again = await inA((tx) => reissueInvitation(tx, first.id));
    if (!again) throw new Error("not reissued");
    expect(await brandNames(await join(again.token, "nia@example.com"))).toEqual([
      "Acorn",
      "Cedar",
    ]);

    // An invitation to every brand, as before.
    const every = await invite("member", null, "ned@example.com");
    expect(await brandNames(await join(every.token, "ned@example.com"))).toHaveLength(3);

    // Its only brand deleted before it's accepted: no brands, never every one.
    const doomed = randomUUID();
    await inA((tx) =>
      tx.insert(brands).values({
        workspaceId: A,
        id: doomed,
        name: "Doomed",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      }),
    );
    const last = await invite("member", [doomed], "nat@example.com");
    await inA((tx) => tx.delete(brands).where(eq(brands.id, doomed)));
    expect(await brandNames(await join(last.token, "nat@example.com"))).toEqual([]);

    // Someone already in keeps what they have: a stray invitation widens nobody.
    const [row] = await inA((tx) =>
      tx
        .insert(invitations)
        .values({
          workspaceId: A,
          id: randomUUID(),
          email: "sam@example.com",
          role: "member",
          tokenHash: hashSecret("stray"),
          expiresAt: new Date(Date.now() + 60_000),
        })
        .returning(),
    );
    expect(row).toBeDefined();
    await system.acceptInvitation("stray", { id: scoped, email: "sam@example.com" });
    expect(await brandNames(scoped)).toEqual(["Acorn"]);
  });

  it("shows no invitation, or its brands, to someone held to some brands", async () => {
    await inA((tx) =>
      createInvitation(tx, {
        workspaceId: A,
        email: "client@example.com",
        role: "member",
        brandIds: [acorn],
        invitedBy: owner,
      }),
    );
    await as(scoped, async (tx) => {
      expect(await listInvitations(tx)).toEqual([]);
      expect(await tx.select().from(invitationBrands)).toEqual([]);
    });
  });

  it("lets someone held to some brands leave", async () => {
    const id = randomUUID();
    await conn.tenant.withUser(id, (tx) =>
      tx.insert(users).values({ id, email: "leaving@example.com" }),
    );
    await inA(async (tx) => {
      await tx.insert(memberships).values({ workspaceId: A, userId: id, role: "member" });
      await setMemberAccess(tx, id, { role: "member", brandIds: [acorn] });
    });
    expect(await as(id, (tx) => removeMember(tx, id))).toEqual({
      apiKeys: 0,
      shareLinks: 0,
      invitations: 0,
    });
    await expect(brandNames(id)).rejects.toThrow(NotAMemberError);
  });

  it("writes a scoped member's own changes to the audit log, and shows them none of it", async () => {
    const id = randomUUID();
    await conn.tenant.withUser(id, (tx) =>
      tx.insert(users).values({ id, email: "logged@example.com", name: "Lou" }),
    );
    await inA(async (tx) => {
      await tx.insert(memberships).values({ workspaceId: A, userId: id, role: "member" });
      await setMemberAccess(tx, id, { role: "member", brandIds: [acorn] });
    });
    const audit = {
      workspaceId: A,
      actor: { kind: "user" as const, userId: id, name: "Lou", email: "logged@example.com" },
    };
    await withMember(
      conn.tenant,
      id,
      A,
      async (tx) => {
        await recordAudit(tx, "settings.changed", null, "mcp_on");
        // Not even their own: a page of it would show the rest is there.
        expect((await listAuditEvents(tx)).events).toEqual([]);
        await removeMember(tx, id);
      },
      { audit },
    );
    const { events } = await as(admin, (tx) => listAuditEvents(tx, { actorUserId: id }));
    expect(events.map((e) => [e.action, e.target?.label])).toEqual([
      ["member.removed", "Lou"],
      ["settings.changed", undefined],
    ]);
    // Another workspace's log can't be written to under this one's name.
    await expect(withMember(conn.tenant, scoped, B, async () => "ran", { audit })).rejects.toThrow(
      /another workspace/,
    );
  });

  it("follows a connection to another brand", async () => {
    const connectionId = connectionOf.get(acorn) ?? "";
    const seen = (user: string) =>
      as(user, async (tx) => (await tx.select({ id: connections.id }).from(connections)).length);
    expect([await seen(scoped), await seen(other)]).toEqual([1, 1]);
    const move = (to: string) =>
      inA((tx) =>
        tx.update(connections).set({ brandId: to }).where(eq(connections.id, connectionId)),
      );
    await move(birch);
    try {
      expect([await seen(scoped), await seen(other)]).toEqual([0, 2]);
    } finally {
      await move(acorn);
    }
  });

  it("leaves nothing that opens more when a brand is deleted", async () => {
    // A key for one brand whose brand became null would read every brand.
    const wider = await inA((tx) =>
      tx.execute<{ name: string }>(sql`
        select c.conrelid::regclass::text as name from pg_constraint c
        where c.contype = 'f' and c.confrelid = 'brands'::regclass and c.confdeltype in ('n', 'd')
        order by 1`),
    );
    expect(wider.rows.map((r) => r.name)).toEqual([]);
    const doomed = randomUUID();
    const key = await inA(async (tx) => {
      await tx.insert(brands).values({
        workspaceId: A,
        id: doomed,
        name: "Doomed",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      });
      await setMemberAccess(tx, scoped, { role: "member", brandIds: [doomed] });
      return createApiKey(tx, A, { name: "one", brandId: doomed, createdBy: owner });
    });
    await conn.tenant.withWorkspaceUser(A, scoped, (tx) =>
      createConversation(tx, A, scoped, doomed, "Doomed"),
    );
    await inA((tx) => tx.delete(brands).where(eq(brands.id, doomed)));
    expect(await system.authenticateApiKey(key.token)).toBeNull();
    expect(await brandNames(scoped)).toEqual([]);
  });

  it("filters warehouse rows once per query, keeping the index and the partitions", async () => {
    const run = randomUUID();
    await inA(async (tx) => {
      await tx.execute(
        sql`select ensure_month_partitions('wh.ad_campaign_daily', '2026-01-01', '2026-12-01')`,
      );
      for (const connectionId of connectionOf.values()) {
        await tx.execute(sql`
          insert into wh.ad_campaign_daily (workspace_id, connection_id, date, campaign_id,
            source_tz, currency, impressions, clicks, spend, run_id)
          select ${A}, ${connectionId}, d::date, 'c' || c, 'UTC', 'USD', 1, 1, 1, ${run}
          from generate_series('2026-01-01'::date, '2026-12-31'::date, '1 day') d,
            generate_series(1, 20) c`);
      }
    });
    const connectionIds = [...connectionOf.values()];
    const month = (tx: ScopedTx, explain: boolean) =>
      tx.execute<
        Record<string, string>
      >(sql`${sql.raw(explain ? "explain (analyze, costs off)" : "")}
        select connection_id, sum(spend)::text as spend from ${adCampaignDaily}
        where connection_id = any (${sql.param(connectionIds)}::uuid[])
          and date between '2026-03-01' and '2026-03-31'
        group by 1`);
    const plan = (user: string) =>
      as(user, async (tx) => (await month(tx, true)).rows.map((r) => r["QUERY PLAN"]).join("\n"));

    expect((await as(scoped, (tx) => month(tx, false))).rows).toEqual([
      { connection_id: connectionOf.get(acorn), spend: "620.000000" },
    ]);
    expect((await as(everywhere, (tx) => month(tx, false))).rows).toHaveLength(3);

    for (const user of [scoped, everywhere]) {
      const text = await plan(user);
      // The scope is read in initplans, March's partition alone is read, and by its index.
      expect(text).toMatch(/InitPlan/);
      expect(text).toMatch(/ad_campaign_daily_\w*2026_?03/);
      expect(text).not.toMatch(/ad_campaign_daily_\w*2026_?0[24]/);
      expect(text).toMatch(/Index Cond: .*workspace_id/);
    }
    // With every brand, the connections are never looked up at all.
    expect(await plan(everywhere)).toMatch(/InitPlan 2.*\n\s*->\s*Result \(never executed\)/);
  });
});
