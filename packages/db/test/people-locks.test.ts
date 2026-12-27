// Everything that changes a workspace's people takes its locks in one order (the top of team.ts), so
// someone holding invitation links can't make an owner's change fail. An admin about to lose their
// role had only to keep posting links they'd sent to others: each held the invitation and the
// workspace while the change held theirs and waited for both. No retry here: with one, a deadlock
// would still show as a change that took a second longer.
import { randomUUID } from "node:crypto";
import { isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  createApiKey,
  createInvitation,
  getMembership,
  invitations,
  isLockFailure,
  listInvitations,
  memberships,
  postgresError,
  reissueInvitation,
  removeMember,
  retryDeadlock,
  revokeInvitation,
  setMemberAccess,
  systemDatabase,
  users,
  withMember,
  workspaces,
  type AuditContext,
  type Connection,
  type ScopedTx,
  type SystemDatabase,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const brand = randomUUID();
const owner = randomUUID();
const audit: AuditContext = {
  workspaceId: A,
  actor: { kind: "user", userId: owner, name: "Olive", email: "olive@example.com" },
};

describe.runIf(adminUrl)("changing a workspace's people while links are accepted", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let system: SystemDatabase;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>, log: AuditContext | null = null) =>
    conn.tenant.withWorkspace(A, fn, { audit: log });
  let n = 0;
  async function person(): Promise<{ id: string; email: string }> {
    const id = randomUUID();
    const email = `p${++n}@example.com`;
    await conn.tenant.withUser(id, (tx) => tx.insert(users).values({ id, email, name: `P${n}` }));
    return { id, email };
  }

  beforeAll(async () => {
    db = await migratedDatabase("backcast_people_locks");
    conn = connect(db.appUrl, { max: 12 });
    system = systemDatabase(db.systemUrl, { max: 8 });
    await conn.tenant.withUser(owner, (tx) =>
      tx.insert(users).values({ id: owner, email: "olive@example.com" }),
    );
    await inA(async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "A", slug: "people-locks" });
      await tx.insert(brands).values({
        workspaceId: A,
        id: brand,
        name: "b",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      });
      await tx.insert(memberships).values({ workspaceId: A, userId: owner, role: "owner" });
    });
  }, 120_000);

  afterAll(async () => {
    await system?.close();
    await conn?.close();
    await db?.drop();
  });

  for (const [logged, log] of [
    ["on", audit],
    ["off", null],
  ] as const) {
    it(`never fails for it, with the audit log ${logged}`, async () => {
      const attacker = await person();
      const problems: unknown[] = [];
      const note = (error: unknown) => {
        problems.push(postgresError(error)?.code ?? error);
      };
      for (let round = 0; round < 12; round++) {
        await inA((tx) =>
          tx
            .insert(memberships)
            .values({ workspaceId: A, userId: attacker.id, role: "admin" })
            .onConflictDoNothing(),
        );
        await inA((tx) =>
          setMemberAccess(tx, attacker.id, { role: "admin", brandIds: null }, new Date()),
        );
        // What they've sent: some to people who accept as it happens, some only to be held.
        const invited = await Promise.all([person(), person(), person()]);
        const sent = await inA(async (tx) => {
          const links = [];
          for (const { email } of [...invited, { email: `x${round}${logged}@example.com` }]) {
            links.push(
              await createInvitation(tx, {
                workspaceId: A,
                email,
                role: "admin",
                invitedBy: attacker.id,
              }),
            );
          }
          return links;
        });
        let over = false;
        const posting = Array.from({ length: 5 }, async (_, i) => {
          while (!over) {
            const link = sent[i % sent.length];
            const outcome = await system
              .acceptInvitation(link?.token ?? "", attacker, new Date(), log)
              .catch(note);
            if (outcome?.ok) problems.push("accepted a link to someone else");
          }
        });
        await new Promise((r) => setTimeout(r, 5));
        const accepting = invited.map((who, i) =>
          system.acceptInvitation(sent[i]?.token ?? "", who, new Date(), log).catch(note),
        );
        // By turns the three ways of losing what they had.
        const change = [
          (tx: ScopedTx) => setMemberAccess(tx, attacker.id, { role: "member", brandIds: [brand] }),
          (tx: ScopedTx) => setMemberAccess(tx, attacker.id, { role: "member", brandIds: null }),
          (tx: ScopedTx) => removeMember(tx, attacker.id),
        ][round % 3] as (tx: ScopedTx) => Promise<unknown>;
        await inA(change, log).catch(note);
        await Promise.all(accepting);
        over = true;
        await Promise.all(posting);
        // Saved, and nothing of theirs left open: each link was accepted first or revoked.
        const after = await inA((tx) => getMembership(tx, attacker.id));
        expect(after?.role ?? "gone").toBe(round % 3 === 2 ? "gone" : "member");
        expect(await inA((tx) => listInvitations(tx))).toEqual([]);
      }
      expect(problems).toEqual([]);
    }, 60_000);
  }

  it("never fails for people being invited, resent and withdrawn by each other", async () => {
    const [ann, bob] = [await person(), await person()];
    const problems: unknown[] = [];
    const note = (error: unknown) => {
      problems.push(postgresError(error)?.code ?? error);
    };
    for (let round = 0; round < 15; round++) {
      const ids = await inA(async (tx) => {
        await tx
          .insert(memberships)
          .values([ann, bob].map((p) => ({ workspaceId: A, userId: p.id, role: "admin" as const })))
          .onConflictDoNothing();
        const made = [];
        // Each has sent one to the other's address, as a race can leave, and one to a stranger.
        for (const [by, email] of [
          [ann, bob.email],
          [bob, ann.email],
          [ann, `s${round}a@example.com`],
          [bob, `s${round}b@example.com`],
        ] as const) {
          const id = randomUUID();
          await tx.insert(invitations).values({
            workspaceId: A,
            id,
            email,
            role: "admin",
            tokenHash: (randomUUID() + randomUUID()).replaceAll("-", ""),
            invitedBy: by.id,
            expiresAt: new Date(Date.now() + 60_000),
          });
          made.push(id);
        }
        return made;
      });
      await Promise.all([
        inA((tx) => removeMember(tx, ann.id), audit).catch(note),
        inA((tx) => setMemberAccess(tx, bob.id, { role: "member", brandIds: [brand] })).catch(note),
        inA((tx) => reissueInvitation(tx, ids[2] ?? "")).catch(note),
        inA((tx) => reissueInvitation(tx, ids[3] ?? "")).catch(note),
        inA((tx) => revokeInvitation(tx, ids[2] ?? "")).catch(note),
        inA((tx) => revokeInvitation(tx, ids[1] ?? ""), audit).catch(note),
      ]);
      await inA(async (tx) => {
        await tx
          .update(invitations)
          .set({ revokedAt: new Date() })
          .where(isNull(invitations.acceptedAt));
        await setMemberAccess(tx, bob.id, { role: "admin", brandIds: null });
      }).catch(note);
    }
    expect(problems).toEqual([]);
  }, 60_000);

  it("gives up in seconds, changing nothing, when what they're making won't finish", async () => {
    const maker = await person();
    await inA((tx) =>
      tx.insert(memberships).values({ workspaceId: A, userId: maker.id, role: "admin" }),
    );
    let go = () => {};
    const held = new Promise<void>((resolve) => (go = resolve));
    let started = () => {};
    const making = new Promise<void>((resolve) => (started = resolve));
    const key = withMember(
      conn.tenant,
      maker.id,
      A,
      async (tx) => {
        started();
        await held;
        await createApiKey(tx, A, { name: "slow", brandId: null, createdBy: maker.id });
      },
      { hold: true },
    );
    await making;
    const from = Date.now();
    const error = await inA((tx) => removeMember(tx, maker.id)).catch((e: unknown) => e);
    expect(isLockFailure(error)).toBe(true);
    expect(Date.now() - from).toBeLessThan(4_000);
    expect(await inA((tx) => getMembership(tx, maker.id))).toEqual({
      role: "admin",
      brandIds: null,
    });
    go();
    await key;
    expect(await inA((tx) => removeMember(tx, maker.id))).toMatchObject({ apiKeys: 1 });
  }, 20_000);

  it("keeps a purge from starting while someone joins", async () => {
    // What acceptInvitation takes on the workspace: weaker than the purge's own lock, and enough.
    const past = new Date(Date.now() - 60_000);
    const schedule = (deleteAfter: Date | null) =>
      inA((tx) =>
        tx.update(workspaces).set({
          deletionRequestedAt: deleteAfter,
          deletionOrigin: deleteAfter && "host",
          deleteAfter,
        }),
      );
    await schedule(past);
    try {
      let starting: Promise<boolean> | undefined;
      const during = await inA(async (tx) => {
        await tx.select({ id: workspaces.id }).from(workspaces).for("no key update");
        starting = system.workspaceDeletions.start(A);
        return Promise.race([
          starting,
          new Promise((resolve) => setTimeout(() => resolve("waiting"), 150)),
        ]);
      });
      expect(during).toBe("waiting");
      expect(await starting).toBe(true);
    } finally {
      await inA((tx) => tx.update(workspaces).set({ deletionStartedAt: null }));
      await schedule(null);
    }
  });

  it("runs a change once more after a deadlock, and only once", async () => {
    const deadlock = Object.assign(new Error("deadlock detected"), { code: "40P01" });
    let runs = 0;
    expect(
      await retryDeadlock(async () => (++runs === 1 ? Promise.reject(deadlock) : "done")),
    ).toBe("done");
    runs = 0;
    const always = retryDeadlock(() => (runs++, Promise.reject(deadlock)));
    await expect(always).rejects.toBe(deadlock);
    expect(runs).toBe(2);
    expect(isLockFailure(deadlock)).toBe(true);
    // Anything else isn't run again.
    runs = 0;
    const other = retryDeadlock(() => (runs++, Promise.reject(new Error("no"))));
    await expect(other).rejects.toThrow("no");
    expect(runs).toBe(1);
  });
});
