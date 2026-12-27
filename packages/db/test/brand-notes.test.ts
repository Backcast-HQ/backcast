// A brand's notes (ADR 0053, section 2): made, edited and deleted with a change log, listed by the
// days they cover, internal ones left out for a shared reader, scoped notes only for their
// connection, a connection of another brand refused, and another workspace's notes never seen.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  connections,
  createBrandNote,
  deleteBrandNote,
  getBrandNote,
  listBrandNoteChanges,
  listBrandNotes,
  memberships,
  NoteError,
  updateBrandNote,
  users,
  workspaces,
  type Connection,
  type ScopedTx,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const brandA = randomUUID();
const brandA2 = randomUUID();
const brandB = randomUUID();
const userA = randomUUID();
const userB = randomUUID();
const metaA = randomUUID();
const googleA = randomUUID();
const metaA2 = randomUUID();

describe.runIf(adminUrl)("brand notes", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inA = <T>(run: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(A, run);
  const inB = <T>(run: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(B, run);
  const refused = (p: Promise<unknown>) =>
    p.then(
      () => null,
      (e: unknown) => (e instanceof NoteError ? e.message : Promise.reject(e)),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_brand_notes");
    c = connect(db.appUrl, { max: 2 });
    for (const [user, email] of [
      [userA, "notes-a@example.com"],
      [userB, "notes-b@example.com"],
    ] as const) {
      await c.tenant.withUser(user, (tx) =>
        tx.insert(users).values({ id: user, email, name: email.slice(0, 7) }),
      );
    }
    for (const [ws, slug, brandIds, user] of [
      [A, "alpha", [brandA, brandA2], userA],
      [B, "bravo", [brandB], userB],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        for (const brand of brandIds) {
          await tx.insert(brands).values({
            workspaceId: ws,
            id: brand,
            name: slug,
            reportingTimeZone: "UTC",
            reportingCurrency: "USD",
          });
        }
        await tx.insert(memberships).values({ workspaceId: ws, userId: user, role: "admin" });
      });
    }
    await inA(async (tx) => {
      for (const [id, brand, provider] of [
        [metaA, brandA, "meta-ads"],
        [googleA, brandA, "google-ads"],
        [metaA2, brandA2, "meta-ads"],
      ] as const) {
        await tx.insert(connections).values({
          workspaceId: A,
          id,
          brandId: brand,
          provider,
          externalAccountId: `${brand}-${provider}`,
          name: provider,
        });
      }
    });
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("makes notes, internal unless shared, and lists them by the days they cover", async () => {
    await inA(async (tx) => {
      await createBrandNote(tx, {
        brandId: brandA,
        input: { date: "2026-03-12", text: "  Site migration  " },
        by: userA,
        mayShare: true,
      });
      await createBrandNote(tx, {
        brandId: brandA,
        input: { date: "2026-03-01", through: "2026-03-07", text: "Spring sale", shared: true },
        by: userA,
        mayShare: true,
      });
      await createBrandNote(tx, {
        brandId: brandA,
        input: {
          date: "2026-03-20",
          text: "Raised the prospecting budget",
          connection_id: metaA,
          campaign_id: "120200000000001",
        },
        by: userA,
        mayShare: true,
      });
    });
    const all = await inA((tx) => listBrandNotes(tx, brandA));
    expect(all.map((n) => [n.date, n.through, n.text, n.shared, n.createdBy])).toEqual([
      ["2026-03-20", null, "Raised the prospecting budget", false, "notes-a"],
      ["2026-03-12", null, "Site migration", false, "notes-a"],
      ["2026-03-01", "2026-03-07", "Spring sale", true, "notes-a"],
    ]);
    // A run of days counts on every day it covers.
    const days = await inA((tx) =>
      listBrandNotes(tx, brandA, { from: "2026-03-05", to: "2026-03-12" }),
    );
    expect(days.map((n) => n.text)).toEqual(["Site migration", "Spring sale"]);
    const shared = await inA((tx) => listBrandNotes(tx, brandA, { sharedOnly: true }));
    expect(shared.map((n) => n.text)).toEqual(["Spring sale"]);
    // A note scoped to Meta shows on Meta's charts, never Google's.
    const google = await inA((tx) => listBrandNotes(tx, brandA, { connections: [googleA] }));
    expect(google.map((n) => n.text)).toEqual(["Site migration", "Spring sale"]);
    const meta = await inA((tx) => listBrandNotes(tx, brandA, { connections: [metaA] }));
    expect(meta).toHaveLength(3);
  });

  it("refuses what the rules don't allow, and another brand's connection", async () => {
    const make = (input: Parameters<typeof createBrandNote>[1]["input"], brandId = brandA) =>
      refused(inA((tx) => createBrandNote(tx, { brandId, input, by: userA, mayShare: true })));
    expect(await make({ date: "2026-03-01", text: "   " })).toBe("Write the note");
    expect(await make({ date: "2026-03-01", text: "x".repeat(501) })).toBe(
      "A note is at most 500 characters",
    );
    expect(await make({ date: "2026-03-05", through: "2026-03-01", text: "Backwards" })).toBe(
      "The last day comes after the first",
    );
    expect(await make({ date: "2026-03-05", text: "No connection", campaign_id: "1" })).toBe(
      "A campaign is picked with its connection",
    );
    expect(await make({ date: "2026-03-05", text: "Other brand", connection_id: metaA2 })).toBe(
      "That connection isn't one of this brand's",
    );
  });

  it("edits and deletes a note, each in its change log, and a deleted note leaves the lists", async () => {
    const [note] = await inA((tx) =>
      listBrandNotes(tx, brandA, { from: "2026-03-12", to: "2026-03-12" }),
    );
    if (!note) throw new Error("no note");
    const edited = await inA((tx) =>
      updateBrandNote(tx, {
        brandId: brandA,
        id: note.id,
        input: { date: "2026-03-13", text: "Site migration, moved a day", shared: true },
        by: userA,
        mayShare: true,
      }),
    );
    expect(edited?.date).toBe("2026-03-13");
    expect(edited?.shared).toBe(true);
    // Another brand's id changes nothing.
    expect(
      await inA((tx) =>
        updateBrandNote(tx, {
          brandId: brandA2,
          id: note.id,
          input: { date: "2026-03-01", text: "x" },
          by: userA,
          mayShare: true,
        }),
      ),
    ).toBeNull();
    expect(
      await inA((tx) =>
        deleteBrandNote(tx, { brandId: brandA, id: note.id, by: userA, mayShare: true }),
      ),
    ).toBe(true);
    expect(
      await inA((tx) =>
        deleteBrandNote(tx, { brandId: brandA, id: note.id, by: userA, mayShare: true }),
      ),
    ).toBe(false);
    expect(await inA((tx) => getBrandNote(tx, note.id))).toBeNull();
    const log = await inA((tx) => listBrandNoteChanges(tx, note.id));
    expect(log.map((e) => [e.detail.action, e.changedBy])).toEqual([
      ["created", "notes-a"],
      ["edited", "notes-a"],
      ["deleted", "notes-a"],
    ]);
    expect(log[1]?.detail).toMatchObject({
      before: { date: "2026-03-12", text: "Site migration", shared: false },
      after: { date: "2026-03-13", text: "Site migration, moved a day", shared: true },
    });
  });

  it("without mayShare, writes internal notes but shares none and leaves shared ones alone", async () => {
    const share = "Only owners and admins can share a note";
    const shared = "Only owners and admins can change or delete a shared note";
    const day = { date: "2026-05-02", text: "Member's note" };
    const by = { brandId: brandA, by: userA };
    expect(
      await refused(
        inA((tx) =>
          createBrandNote(tx, { ...by, input: { ...day, shared: true }, mayShare: false }),
        ),
      ),
    ).toBe(share);
    const own = await inA((tx) => createBrandNote(tx, { ...by, input: day, mayShare: false }));
    const edit = (input: Parameters<typeof createBrandNote>[1]["input"], mayShare: boolean) =>
      inA((tx) => updateBrandNote(tx, { ...by, id: own.id, input, mayShare }));
    expect((await edit({ ...day, text: "Reworded" }, false))?.text).toBe("Reworded");
    expect(await refused(edit({ ...day, shared: true }, false))).toBe(share);

    // Shared by an admin: its writer can't reword it, take it back or delete it.
    await edit({ ...day, shared: true }, true);
    expect(await refused(edit({ ...day, text: "New words", shared: true }, false))).toBe(shared);
    expect(await refused(edit(day, false))).toBe(shared);
    expect(
      await refused(inA((tx) => deleteBrandNote(tx, { ...by, id: own.id, mayShare: false }))),
    ).toBe(shared);
    expect((await inA((tx) => getBrandNote(tx, own.id)))?.text).toBe("Member's note");

    // Internal again, it's the team's to delete.
    await edit(day, true);
    expect(await inA((tx) => deleteBrandNote(tx, { ...by, id: own.id, mayShare: false }))).toBe(
      true,
    );
  });

  it("keeps each workspace's notes to itself", async () => {
    const [note] = await inA((tx) => listBrandNotes(tx, brandA));
    if (!note) throw new Error("no note");
    expect(await inB((tx) => listBrandNotes(tx, brandA))).toEqual([]);
    expect(await inB((tx) => getBrandNote(tx, note.id))).toBeNull();
    expect(await inB((tx) => listBrandNoteChanges(tx, note.id))).toEqual([]);
    expect(
      await inB((tx) =>
        updateBrandNote(tx, {
          brandId: brandA,
          id: note.id,
          input: { date: "2026-03-01", text: "x" },
          by: userB,
          mayShare: true,
        }),
      ),
    ).toBeNull();
    expect(
      await inB((tx) =>
        deleteBrandNote(tx, { brandId: brandA, id: note.id, by: userB, mayShare: true }),
      ),
    ).toBe(false);
    // Writing into another workspace's brand is refused by the database.
    await expect(
      inB((tx) =>
        createBrandNote(tx, {
          brandId: brandA,
          input: { date: "2026-03-01", text: "x" },
          by: userB,
          mayShare: true,
        }),
      ),
    ).rejects.toThrow();
    expect((await inA((tx) => listBrandNotes(tx, brandA))).length).toBe(2);
  });
});
