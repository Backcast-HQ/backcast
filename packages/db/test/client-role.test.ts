// The client role (ADR 0060): refused unless a caller lets clients in, never able to change
// anything but their own leaving, and shown only what the team shares, whatever is asked.
import { randomUUID } from "node:crypto";
import type { ReportDefinition } from "@backcast/reporting";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  auditGate,
  brandNotes,
  brands,
  connect,
  createApiKey,
  createBrandNote,
  createConversation,
  createInvitation,
  createReport,
  getBrandNote,
  getMembership,
  getPublishedReport,
  getReport,
  listAuditEvents,
  listBrandNotes,
  listBrands,
  listMembers,
  listReportsAsPublished,
  listReports,
  memberships,
  NotAMemberError,
  postgresError,
  publishReport,
  recordAudit,
  recordSignIn,
  removeMember,
  reportVersions,
  saveReport,
  ScopeError,
  setMemberAccess,
  setMemberRole,
  systemDatabase,
  targets,
  targetVersions,
  users,
  withMember,
  workspaces,
  type Connection,
  type ScopedTx,
  type SystemDatabase,
  type WithMemberOptions,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const [acorn, birch] = [randomUUID(), randomUUID()];
const owner = randomUUID();
const client = randomUUID();
const definition: ReportDefinition = {
  version: 1,
  controls: [
    { id: "range", type: "date_range", default: "last_month", interactive: true },
    { id: "compare", type: "compare", default: "previous_period", interactive: true },
  ],
  tabs: [
    {
      id: "summary",
      name: "Summary",
      modules: [{ id: "kpis", type: "kpis", metrics: ["revenue"] }],
    },
  ],
};

async function code(promise: Promise<unknown>): Promise<string | undefined> {
  return postgresError(
    await promise.then(
      () => undefined,
      (e: unknown) => e,
    ),
  )?.code;
}

describe.runIf(adminUrl)("the client role", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let system: SystemDatabase;
  let published = "";
  let draft = "";
  let sharedTarget = "";
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(A, fn);
  const asClient = <T>(fn: (tx: ScopedTx) => Promise<T>, options: WithMemberOptions = {}) =>
    withMember(conn.tenant, client, A, fn, { clients: "read", ...options });

  beforeAll(async () => {
    db = await migratedDatabase("backcast_client_role");
    conn = connect(db.appUrl, { max: 4 });
    system = systemDatabase(db.systemUrl);
    for (const [id, name] of [
      [owner, "Olive"],
      [client, "Cleo"],
    ] as const) {
      const email = `${name.toLowerCase()}@example.com`;
      await conn.tenant.withUser(id, (tx) => tx.insert(users).values({ id, email, name }));
    }
    await inA(async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "Alpha", slug: "clients-alpha" });
      for (const [id, name] of [
        [acorn, "Acorn"],
        [birch, "Birch"],
      ] as const) {
        await tx.insert(brands).values({
          workspaceId: A,
          id,
          name,
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
      }
      await tx.insert(memberships).values([
        { workspaceId: A, userId: owner, role: "owner" },
        { workspaceId: A, userId: client, role: "member" },
      ]);
      await setMemberAccess(tx, client, { role: "client", brandIds: [acorn] });

      const make = (name: string, brandId = acorn) =>
        createReport(tx, { brandId, name, definition, userId: owner });
      const first = await make("June, as published");
      await publishReport(tx, {
        brandId: acorn,
        id: first.id,
        loadedAt: first.updatedAt,
        userId: owner,
      });
      // Edited since: the draft's new name and what it holds aren't out yet.
      const now = await getReport(tx, acorn, first.id);
      if (!now) throw new Error("no report");
      await saveReport(tx, {
        brandId: acorn,
        id: first.id,
        name: "June, do not send",
        definition,
        loadedAt: now.updatedAt,
        userId: owner,
      });
      published = first.id;
      draft = (await make("Never published")).id;

      for (const visibility of ["shared", "internal"] as const) {
        const id = randomUUID();
        const engagementId = randomUUID();
        await tx.execute(sql`insert into engagements (workspace_id, id, brand_id, name)
          values (${A}, ${engagementId}, ${acorn}, ${visibility})`);
        await tx.insert(targets).values({
          workspaceId: A,
          id,
          brandId: acorn,
          engagementId,
          metricKey: "spend@meta-ads",
          rule: "reach",
          period: "month",
          reads: "brand",
          visibility,
        });
        await tx
          .insert(targetVersions)
          .values({ workspaceId: A, targetId: id, validFrom: "2026-01-01", value: "100" });
        if (visibility === "shared") sharedTarget = id;
        await createBrandNote(tx, {
          brandId: acorn,
          input: {
            date: "2026-06-01",
            text: `${visibility} note`,
            shared: visibility === "shared",
          },
          by: owner,
          mayShare: true,
        });
      }
      await createApiKey(tx, A, { name: "acorn", brandId: acorn, createdBy: owner });
    });
  }, 120_000);

  afterAll(async () => {
    await system?.close();
    await conn?.close();
    await db?.drop();
  });

  it("refuses a client, as someone who isn't a member, unless the caller lets them in", async () => {
    let ran = false;
    await expect(
      withMember(conn.tenant, client, A, async () => {
        ran = true;
      }),
    ).rejects.toThrow(NotAMemberError);
    expect(ran).toBe(false);
    expect((await asClient(listBrands)).map((b) => b.name)).toEqual(["Acorn"]);
    // Letting clients in lets in nobody else.
    await expect(
      withMember(conn.tenant, randomUUID(), A, listBrands, { clients: "read" }),
    ).rejects.toThrow(NotAMemberError);
  });

  it("gives a client a transaction that can't change anything, and can't be made to", async () => {
    const note = { brandId: acorn, input: { date: "2026-06-02", text: "hi", shared: true } };
    expect(
      await code(asClient((tx) => createBrandNote(tx, { ...note, by: client, mayShare: true }))),
    ).toBe("25006");
    expect(await code(asClient((tx) => tx.update(brands).set({ name: "Mine now" })))).toBe("25006");
    expect(await code(asClient((tx) => tx.delete(memberships)))).toBe("25006");
    expect(await code(asClient((tx) => tx.execute(sql`set transaction read write`)))).toBe("25001");
    // The next transaction on the pool isn't affected.
    await inA((tx) =>
      tx
        .update(brands)
        .set({ name: "Acorn" })
        .where(sql`id = ${acorn}`),
    );
  });

  it("shows a client shared targets and notes only, even when internal ones are asked for", async () => {
    await asClient(async (tx) => {
      expect((await tx.select().from(targets)).map((t) => t.id)).toEqual([sharedTarget]);
      expect((await tx.select().from(targetVersions)).map((t) => t.targetId)).toEqual([
        sharedTarget,
      ]);
      const notes = await listBrandNotes(tx, acorn, { sharedOnly: false });
      expect(notes.map((n) => [n.text, n.createdBy])).toEqual([["shared note", null]]);
    });
    // A shared note deleted is gone for them, though its row stays for the team.
    const [shared] = await inA((tx) =>
      tx
        .select()
        .from(brandNotes)
        .where(sql`shared`),
    );
    await inA((tx) =>
      tx
        .update(brandNotes)
        .set({ deletedAt: new Date() })
        .where(sql`id = ${shared?.id}`),
    );
    await asClient(async (tx) => {
      expect(await tx.select().from(brandNotes)).toEqual([]);
      expect(await getBrandNote(tx, shared?.id ?? "")).toBeNull();
    });
  });

  it("shows a client reports as published, and nothing of a draft or its history", async () => {
    await asClient(async (tx) => {
      expect(await listReportsAsPublished(tx, acorn)).toMatchObject([
        { id: published, name: "June, as published", dashboard: false },
      ]);
      expect((await listReports(tx, acorn)).map((r) => r.id)).toEqual([published]);
      expect(await getReport(tx, acorn, draft)).toBeNull();
      expect(await getPublishedReport(tx, acorn, published)).toMatchObject({
        name: "June, as published",
        // Who published it is the team's to know.
        publishedBy: null,
      });
      const versions = await tx.select({ version: reportVersions.version }).from(reportVersions);
      expect(versions).toEqual([{ version: 1 }]);
      expect(await listReportsAsPublished(tx, birch)).toEqual([]);
    });
  });

  it("names nobody but themselves", async () => {
    await asClient(async (tx) => {
      expect((await listMembers(tx)).map((m) => [m.name, m.role])).toEqual([["Cleo", "client"]]);
      expect((await tx.select({ name: users.name }).from(users)).map((u) => u.name)).toEqual([
        "Cleo",
      ]);
    });
  });

  it("keeps no conversations for a client, and starts none", async () => {
    await expect(
      conn.tenant.withWorkspaceUser(A, client, (tx) =>
        createConversation(tx, A, client, acorn, "Spend?"),
      ),
    ).rejects.toThrow();
  });

  it("always holds a client to brands, and revokes everything they made as one", async () => {
    const person = randomUUID();
    await conn.tenant.withUser(person, (tx) =>
      tx.insert(users).values({ id: person, email: "pat@example.com" }),
    );
    await inA((tx) =>
      tx.insert(memberships).values({ workspaceId: A, userId: person, role: "admin" }),
    );
    await inA(async (tx) => {
      await createApiKey(tx, A, { name: "in their brand", brandId: acorn, createdBy: person });
      await createInvitation(tx, {
        workspaceId: A,
        email: "x@example.com",
        role: "member",
        invitedBy: person,
      });
      await expect(setMemberAccess(tx, person, { role: "client", brandIds: null })).rejects.toThrow(
        ScopeError,
      );
      await expect(setMemberRole(tx, person, "client")).rejects.toThrow(ScopeError);
      // Even the key for a brand they still have: they're outside the team now.
      expect(await setMemberAccess(tx, person, { role: "client", brandIds: [acorn] })).toEqual({
        apiKeys: 1,
        shareLinks: 0,
        invitations: 1,
      });
    });
  });

  it("drops archived brands from someone made a client, unless they were chosen for them", async () => {
    const person = randomUUID();
    await conn.tenant.withUser(person, (tx) =>
      tx.insert(users).values({ id: person, email: "archie@example.com" }),
    );
    const scope = () => inA(async (tx) => (await getMembership(tx, person))?.brandIds?.sort());
    await inA(async (tx) => {
      await tx.insert(memberships).values({ workspaceId: A, userId: person, role: "member" });
      await setMemberAccess(tx, person, { role: "member", brandIds: [acorn, birch] });
      await tx
        .update(brands)
        .set({ archivedAt: new Date() })
        .where(sql`id = ${birch}`);
    });
    try {
      await inA((tx) => setMemberRole(tx, person, "client"));
      expect(await scope()).toEqual([acorn]);
      await inA((tx) => setMemberAccess(tx, person, { role: "client", brandIds: [acorn, birch] }));
      expect(await scope()).toEqual([acorn, birch].sort());
    } finally {
      await inA((tx) =>
        tx
          .update(brands)
          .set({ archivedAt: null })
          .where(sql`id = ${birch}`),
      );
      await inA((tx) => removeMember(tx, person));
    }
  });

  it("holds an admin's membership though a client's may not be, so nothing they make is missed", async () => {
    const person = randomUUID();
    await conn.tenant.withUser(person, (tx) =>
      tx.insert(users).values({ id: person, email: "hal@example.com" }),
    );
    await inA((tx) =>
      tx.insert(memberships).values({ workspaceId: A, userId: person, role: "admin" }),
    );
    let checked = () => {};
    const passed = new Promise<void>((resolve) => (checked = resolve));
    let go = () => {};
    const held = new Promise<void>((resolve) => (go = resolve));
    const making = withMember(
      conn.tenant,
      person,
      A,
      async (tx) => {
        checked();
        await held;
        await createApiKey(tx, A, {
          name: "every brand",
          brandId: null,
          targetVisibility: "internal",
          createdBy: person,
        });
      },
      { hold: true },
    );
    await passed;
    const changing = inA((tx) =>
      setMemberAccess(tx, person, { role: "client", brandIds: [acorn] }),
    );
    const first = await Promise.race([
      changing.then(() => "changed"),
      new Promise((r) => setTimeout(() => r("waiting"), 150)),
    ]);
    go();
    await making;
    expect(first).toBe("waiting");
    expect(await changing).toMatchObject({ apiKeys: 1 });
    await inA((tx) => removeMember(tx, person));
  });

  it("joins as a client by invitation, with its brands", async () => {
    await expect(
      inA((tx) =>
        createInvitation(tx, {
          workspaceId: A,
          email: "ivy@example.com",
          role: "client",
          invitedBy: owner,
        }),
      ),
    ).rejects.toThrow(ScopeError);
    const { token } = await inA((tx) =>
      createInvitation(tx, {
        workspaceId: A,
        email: "ivy@example.com",
        role: "client",
        brandIds: [birch],
        invitedBy: owner,
      }),
    );
    const ivy = randomUUID();
    await conn.tenant.withUser(ivy, (tx) =>
      tx.insert(users).values({ id: ivy, email: "ivy@example.com" }),
    );
    expect(await system.acceptInvitation(token, { id: ivy, email: "ivy@example.com" })).toEqual({
      ok: true,
      workspaceSlug: "clients-alpha",
    });
    await expect(withMember(conn.tenant, ivy, A, listBrands)).rejects.toThrow(NotAMemberError);
    const seen = await withMember(conn.tenant, ivy, A, listBrands, { clients: "read" });
    expect(seen.map((b) => b.name)).toEqual(["Birch"]);
  });

  it("logs a client's signing in and leaving, and shows them none of the log", async () => {
    const audit = {
      workspaceId: A,
      actor: { kind: "user" as const, userId: client, name: "Cleo", email: "cleo@example.com" },
    };
    const errors: unknown[] = [];
    const onError = (e: unknown) => errors.push(e);
    const ask = () => Promise.resolve(true);
    const gate = auditGate({ ask, onError, tenant: () => conn.tenant });
    const deps = { tenant: conn.tenant, gate, onError };
    const from = { ip: "203.0.113.7", userAgent: "Test" };
    await recordSignIn(deps, "auth.signed_in", client, from);
    await recordSignIn(deps, "auth.sign_in_failed", client, from);
    expect(errors).toEqual([]);
    await asClient(async (tx) => expect((await listAuditEvents(tx)).events).toEqual([]));

    // In a throwaway step: the next test has them leave for good.
    const undo = new Error("undo");
    await expect(
      asClient(
        async (tx) => {
          await removeMember(tx, client);
          throw undo;
        },
        { clients: "write", audit },
      ),
    ).rejects.toBe(undo);
    const actions = async () =>
      (await inA((tx) => listAuditEvents(tx))).events.map((e) => [e.action, e.target?.label]);
    // The event goes with the change, so neither stayed.
    expect(await actions()).toEqual([
      ["auth.sign_in_failed", "Cleo"],
      ["auth.signed_in", undefined],
    ]);
    // Nothing is logged from a read-only transaction: Postgres would refuse it with the change.
    expect(
      await code(asClient((tx) => recordAudit(tx, "settings.changed", null, "mcp_on"), { audit })),
    ).toBe("25006");
  });

  it("lets a client leave, and change nobody's membership, their own included", async () => {
    const audit = {
      workspaceId: A,
      actor: { kind: "user" as const, userId: client, name: "Cleo", email: "cleo@example.com" },
    };
    await asClient(
      async (tx) => {
        // RLS shows them their own row only, and takes no change to it.
        expect((await tx.update(memberships).set({ role: "owner" }).returning()).length).toBe(0);
        expect(await removeMember(tx, owner)).toBeNull();
        expect(await removeMember(tx, client)).toEqual({
          apiKeys: 0,
          shareLinks: 0,
          invitations: 0,
        });
      },
      { clients: "write", audit },
    );
    const [left] = (await inA((tx) => listAuditEvents(tx, { actions: ["member.*"] }))).events;
    expect(left).toMatchObject({
      action: "member.removed",
      summary: "Left the workspace.",
      actor: { userId: client },
      target: { id: client, label: "Cleo" },
    });
    await expect(asClient(listBrands)).rejects.toThrow(NotAMemberError);
    expect((await inA(listMembers)).some((m) => m.userId === owner)).toBe(true);
  });
});
