// Removing a member, or their leaving, ends the access they made that works without their sign-in:
// their API keys (the MCP key too), share links and invitations are revoked in the same
// transaction, kept as the record. Other members' and other workspaces' are left alone.
import { randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  apiKeys,
  brands,
  connect,
  createApiKey,
  createInvitation,
  hashSecret,
  invitations,
  memberAccess,
  memberships,
  removeMember,
  shareLinks,
  systemDatabase,
  turnOnMcp,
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
const brandA = randomUUID();
const brandB = randomUUID();
const owner = randomUUID(); // owner of A and of B
const leaver = randomUUID(); // admin of A and of B; leaves A
const stayer = randomUUID(); // admin of A

let linkCount = 0;
/** A brand-view share link made by `createdBy`, and its working token. */
async function link(
  tx: ScopedTx,
  workspaceId: string,
  brandId: string,
  createdBy: string,
  expiresAt: Date | null = null,
): Promise<string> {
  const linkId = `link${String(++linkCount).padStart(12, "0")}`;
  const secret = randomBytes(32).toString("base64url");
  await tx.insert(shareLinks).values({
    workspaceId,
    linkId,
    brandId,
    viewKind: "brand_report",
    viewId: brandId,
    secretHash: hashSecret(secret),
    tokenSealed: "not-used-here",
    createdBy,
    expiresAt,
  });
  return `${linkId}_${secret}`;
}

describe.runIf(adminUrl)("removing a member", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let system: SystemDatabase;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(A, fn);
  const inB = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(B, fn);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_member_removal");
    conn = connect(db.appUrl, { max: 4 });
    system = systemDatabase(db.systemUrl);
    for (const [id, email] of [
      [owner, "owner@example.com"],
      [leaver, "leaver@example.com"],
      [stayer, "stayer@example.com"],
    ] as const) {
      await conn.tenant.withUser(id, (tx) => tx.insert(users).values({ id, email }));
    }
    for (const [ws, brand, people] of [
      [A, brandA, [leaver, stayer]],
      [B, brandB, [leaver]],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: "w", slug: `w${ws.slice(0, 8)}` });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: "brand",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx
          .insert(memberships)
          .values([
            { workspaceId: ws, userId: owner, role: "owner" },
            ...people.map((userId) => ({ workspaceId: ws, userId, role: "admin" as const })),
          ]);
      });
    }
  }, 120_000);

  afterAll(async () => {
    await system?.close();
    await conn?.close();
    await db?.drop();
  });

  it("revokes only what they made in that workspace, and says how much", async () => {
    const now = new Date();
    const past = new Date(now.getTime() - 86_400_000);
    const future = new Date(now.getTime() + 86_400_000);
    // The leaver's, in A: two API keys, the MCP key, two live links, an expired link and an
    // invitation.
    const mine = await inA(async (tx) => ({
      keys: [
        await createApiKey(tx, A, { name: "one", brandId: null, createdBy: leaver }),
        await createApiKey(tx, A, { name: "two", brandId: brandA, createdBy: leaver }),
        await turnOnMcp(tx, A, { brandId: null, createdBy: leaver, canDraft: true }),
      ],
      links: [await link(tx, A, brandA, leaver), await link(tx, A, brandA, leaver, future)],
      expired: await link(tx, A, brandA, leaver, past),
      invitation: await createInvitation(tx, {
        workspaceId: A,
        email: "guest@example.com",
        role: "admin",
        invitedBy: leaver,
      }),
    }));
    // Someone else's in A, and the leaver's own in B.
    const others = await inA(async (tx) => ({
      key: await createApiKey(tx, A, { name: "stays", brandId: null, createdBy: stayer }),
      link: await link(tx, A, brandA, stayer),
      invitation: await createInvitation(tx, {
        workspaceId: A,
        email: "friend@example.com",
        role: "member",
        invitedBy: stayer,
      }),
    }));
    const inOtherWorkspace = await inB(async (tx) => ({
      key: await createApiKey(tx, B, { name: "b", brandId: null, createdBy: leaver }),
      link: await link(tx, B, brandB, leaver),
      invitation: await createInvitation(tx, {
        workspaceId: B,
        email: "guest@example.com",
        role: "member",
        invitedBy: leaver,
      }),
    }));

    // What the confirmation shows: only what still works.
    const access = await withMember(conn.tenant, owner, A, (tx) => memberAccess(tx, now));
    expect(access.get(leaver)).toEqual({ apiKeys: 3, shareLinks: 2, invitations: 1 });
    expect(access.get(stayer)).toEqual({ apiKeys: 1, shareLinks: 1, invitations: 1 });
    expect(access.has(owner)).toBe(false);
    // B's count is its own.
    expect(
      (await withMember(conn.tenant, owner, B, (tx) => memberAccess(tx, now))).get(leaver),
    ).toEqual({ apiKeys: 1, shareLinks: 1, invitations: 1 });

    for (const k of mine.keys) expect(await system.authenticateApiKey(k.token)).not.toBeNull();
    for (const l of mine.links) expect(await system.shareLinkByToken(l)).not.toBeNull();

    // Leaving: the expired link is revoked too, so nothing can bring it back.
    const revoked = await withMember(conn.tenant, leaver, A, (tx) => removeMember(tx, leaver, now));
    expect(revoked).toEqual({ apiKeys: 3, shareLinks: 3, invitations: 1 });

    for (const k of mine.keys) expect(await system.authenticateApiKey(k.token)).toBeNull();
    for (const l of mine.links) expect(await system.shareLinkByToken(l)).toBeNull();
    expect(await system.invitationByToken(mine.invitation.token)).toMatchObject({
      state: "revoked",
    });
    // The rows stay, revoked then, as the record; the membership's delete cleared who made them.
    const keys = await inA((tx) =>
      tx
        .select({ revokedAt: apiKeys.revokedAt, createdBy: apiKeys.createdBy })
        .from(apiKeys)
        .where(eq(apiKeys.name, "one")),
    );
    expect(keys).toEqual([{ revokedAt: now, createdBy: null }]);
    const links = await inA((tx) =>
      tx.select({ revokedAt: shareLinks.revokedAt }).from(shareLinks),
    );
    expect(links.filter((l) => l.revokedAt?.getTime() === now.getTime())).toHaveLength(3);
    expect(
      await inA((tx) =>
        tx
          .select({ revokedAt: invitations.revokedAt })
          .from(invitations)
          .where(eq(invitations.id, mine.invitation.id)),
      ),
    ).toEqual([{ revokedAt: now }]);

    // Another member's, and the leaver's own in another workspace, keep working.
    expect(await system.authenticateApiKey(others.key.token)).not.toBeNull();
    expect(await system.shareLinkByToken(others.link)).not.toBeNull();
    expect(await system.invitationByToken(others.invitation.token)).toMatchObject({
      state: "open",
    });
    expect(await system.authenticateApiKey(inOtherWorkspace.key.token)).not.toBeNull();
    expect(await system.shareLinkByToken(inOtherWorkspace.link)).not.toBeNull();
    expect(await system.invitationByToken(inOtherWorkspace.invitation.token)).toMatchObject({
      state: "open",
    });
    expect(
      (await withMember(conn.tenant, owner, A, (tx) => memberAccess(tx, now))).has(leaver),
    ).toBe(false);
  });

  it("never reaches another workspace's rows, even for a member of both", async () => {
    // Removing the leaver from B, run from A, finds no one: B's membership is out of A's sight.
    expect(await inA((tx) => removeMember(tx, stayer, new Date()))).not.toBeNull();
    expect(await inA((tx) => removeMember(tx, leaver))).toBeNull();
    const stillB = await inB((tx) =>
      tx
        .select({ userId: memberships.userId })
        .from(memberships)
        .where(eq(memberships.userId, leaver)),
    );
    expect(stillB).toEqual([{ userId: leaver }]);
    expect((await withMember(conn.tenant, owner, B, (tx) => memberAccess(tx))).get(leaver)).toEqual(
      { apiKeys: 1, shareLinks: 1, invitations: 1 },
    );
  });
});
