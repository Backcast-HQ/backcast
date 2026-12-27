// A brand's notes (ADR 0053, migration 0108), through the RLS-scoped transaction. Run each inside
// withWorkspace or withMember; the caller decides who may write (every member who can edit the
// brand) and says who may share (`mayShare`: owners and admins): without it, a note can't be made
// shared, and one that's shared can't be changed or deleted. Which notes a reader outside the team gets is the semantic layer's call: `sharedOnly`
// here is how it asks. A deleted note stays, marked, so its change log keeps what it said.
import { NoteChangeDetail, NoteInput, type NoteSnapshot, type NoteValues } from "@backcast/core";
import { and, asc, desc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { brandNoteChanges, brandNotes } from "./schema/notes.ts";
import { users } from "./schema/tenancy.ts";
import { postgresError, type ScopedTx } from "./tenant.ts";

/** A change the rules don't allow, in words a person can act on. */
export class NoteError extends Error {
  override readonly name = "NoteError";
}

export interface BrandNote {
  id: string;
  brandId: string;
  date: string;
  /** The last day of a run of days; null for one day. */
  through: string | null;
  text: string;
  shared: boolean;
  connectionId: string | null;
  campaignId: string | null;
  /** The writer's name or email; null for a member who has left. */
  createdBy: string | null;
  createdById: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface BrandNoteChange {
  id: string;
  detail: NoteChangeDetail;
  /** The member's name or email; null for one who has left. */
  changedBy: string | null;
  changedAt: Date;
}

const columns = {
  id: brandNotes.id,
  brandId: brandNotes.brandId,
  date: brandNotes.startsOn,
  through: brandNotes.endsOn,
  text: brandNotes.body,
  shared: brandNotes.shared,
  connectionId: brandNotes.connectionId,
  campaignId: brandNotes.campaignId,
  createdBy: sql<string | null>`coalesce(${users.name}, ${users.email})`,
  createdById: brandNotes.createdBy,
  createdAt: brandNotes.createdAt,
  updatedAt: brandNotes.updatedAt,
};

function problem(error: { issues: readonly { path: PropertyKey[]; message: string }[] }): string {
  return error.issues[0]?.message ?? "The note isn't valid";
}

function parse(input: NoteInput): NoteValues {
  const parsed = NoteInput.safeParse(input);
  if (!parsed.success) throw new NoteError(problem(parsed.error));
  return parsed.data;
}

const snapshot = (v: NoteValues | BrandNote): NoteSnapshot =>
  "brandId" in v
    ? {
        date: v.date,
        through: v.through,
        text: v.text,
        shared: v.shared,
        connection_id: v.connectionId,
        campaign_id: v.campaignId,
      }
    : {
        date: v.date,
        through: v.through ?? null,
        text: v.text,
        shared: v.shared,
        connection_id: v.connection_id ?? null,
        campaign_id: v.campaign_id ?? null,
      };

async function log(
  tx: ScopedTx,
  noteId: string,
  detail: NoteChangeDetail,
  by: string | null,
): Promise<void> {
  const checked = NoteChangeDetail.parse(detail);
  await tx.insert(brandNoteChanges).values({
    workspaceId: sql`app_workspace_id()`,
    id: randomUUID(),
    noteId,
    action: checked.action,
    detail: checked,
    changedBy: by,
    changedAt: sql`clock_timestamp()`,
  });
}

const SHARE_REFUSED = "Only owners and admins can share a note";
const SHARED_REFUSED = "Only owners and admins can change or delete a shared note";

/** Holds the note until the transaction ends, so no one shares it between the check and the change. */
async function lockNote(tx: ScopedTx, id: string): Promise<void> {
  await tx
    .select({ id: brandNotes.id })
    .from(brandNotes)
    .where(eq(brandNotes.id, id))
    .for("update");
}

/** Adds a note to the brand, and logs it. `by` is the member writing it. */
export async function createBrandNote(
  tx: ScopedTx,
  note: { brandId: string; input: NoteInput; by: string | null; mayShare: boolean },
): Promise<BrandNote> {
  const v = parse(note.input);
  if (v.shared && !note.mayShare) throw new NoteError(SHARE_REFUSED);
  const id = randomUUID();
  try {
    await tx.insert(brandNotes).values({
      workspaceId: sql`app_workspace_id()`,
      id,
      brandId: note.brandId,
      startsOn: v.date,
      endsOn: v.through ?? null,
      body: v.text,
      shared: v.shared,
      connectionId: v.connection_id ?? null,
      campaignId: v.campaign_id ?? null,
      createdBy: note.by,
      updatedBy: note.by,
    });
  } catch (e) {
    throw foreignKeyProblem(e);
  }
  await log(tx, id, { action: "created", note: snapshot(v) }, note.by);
  const made = await getBrandNote(tx, id);
  if (!made) throw new NoteError("That note couldn't be saved");
  return made;
}

/** Changes a note, and logs what it said before. Null when it's gone (or another brand's). */
export async function updateBrandNote(
  tx: ScopedTx,
  note: { brandId: string; id: string; input: NoteInput; by: string | null; mayShare: boolean },
): Promise<BrandNote | null> {
  const v = parse(note.input);
  await lockNote(tx, note.id);
  const before = await getBrandNote(tx, note.id);
  if (!before || before.brandId !== note.brandId) return null;
  if (before.shared && !note.mayShare) throw new NoteError(SHARED_REFUSED);
  if (v.shared && !note.mayShare) throw new NoteError(SHARE_REFUSED);
  const after = snapshot(v);
  const was = snapshot(before);
  if (JSON.stringify(was) === JSON.stringify(after)) return before;
  try {
    await tx
      .update(brandNotes)
      .set({
        startsOn: v.date,
        endsOn: v.through ?? null,
        body: v.text,
        shared: v.shared,
        connectionId: v.connection_id ?? null,
        campaignId: v.campaign_id ?? null,
        updatedBy: note.by,
        updatedAt: sql`now()`,
      })
      .where(and(eq(brandNotes.id, note.id), isNull(brandNotes.deletedAt)));
  } catch (e) {
    throw foreignKeyProblem(e);
  }
  await log(tx, note.id, { action: "edited", before: was, after }, note.by);
  return getBrandNote(tx, note.id);
}

/** Marks a note deleted, and logs it. False when it was already gone (or another brand's). */
export async function deleteBrandNote(
  tx: ScopedTx,
  note: { brandId: string; id: string; by: string | null; mayShare: boolean },
): Promise<boolean> {
  await lockNote(tx, note.id);
  const before = await getBrandNote(tx, note.id);
  if (!before || before.brandId !== note.brandId) return false;
  if (before.shared && !note.mayShare) throw new NoteError(SHARED_REFUSED);
  await tx
    .update(brandNotes)
    .set({ deletedAt: sql`now()`, updatedBy: note.by, updatedAt: sql`now()` })
    .where(and(eq(brandNotes.id, note.id), isNull(brandNotes.deletedAt)));
  await log(tx, note.id, { action: "deleted", note: snapshot(before) }, note.by);
  return true;
}

/** One note that isn't deleted, by id. */
export async function getBrandNote(tx: ScopedTx, id: string): Promise<BrandNote | null> {
  const [row] = await tx
    .select(columns)
    .from(brandNotes)
    .leftJoin(users, eq(users.id, brandNotes.createdBy))
    .where(and(eq(brandNotes.id, id), isNull(brandNotes.deletedAt)));
  return row ?? null;
}

/**
 * The brand's notes on any of the days from `from` to `to`, by first day. `sharedOnly` leaves out
 * internal ones. `connections`, when given, keeps notes on every chart and those scoped to one of
 * these connections; without it, every note.
 */
export async function listBrandNotes(
  tx: ScopedTx,
  brandId: string,
  opts: {
    from?: string;
    to?: string;
    sharedOnly?: boolean;
    connections?: readonly string[];
  } = {},
): Promise<BrandNote[]> {
  const scoped =
    opts.connections === undefined
      ? undefined
      : opts.connections.length === 0
        ? isNull(brandNotes.connectionId)
        : or(
            isNull(brandNotes.connectionId),
            inArray(brandNotes.connectionId, [...opts.connections]),
          );
  return tx
    .select(columns)
    .from(brandNotes)
    .leftJoin(users, eq(users.id, brandNotes.createdBy))
    .where(
      and(
        eq(brandNotes.brandId, brandId),
        isNull(brandNotes.deletedAt),
        opts.sharedOnly ? eq(brandNotes.shared, true) : undefined,
        opts.to ? lte(brandNotes.startsOn, opts.to) : undefined,
        opts.from
          ? sql`coalesce(${brandNotes.endsOn}, ${brandNotes.startsOn}) >= ${opts.from}::date`
          : undefined,
        scoped,
      ),
    )
    .orderBy(desc(brandNotes.startsOn), asc(brandNotes.createdAt));
}

/** A note's change log, oldest first, deleted notes' too. */
export async function listBrandNoteChanges(
  tx: ScopedTx,
  noteId: string,
): Promise<BrandNoteChange[]> {
  const rows = await tx
    .select({
      id: brandNoteChanges.id,
      detail: brandNoteChanges.detail,
      changedBy: sql<string | null>`coalesce(${users.name}, ${users.email})`,
      changedAt: brandNoteChanges.changedAt,
    })
    .from(brandNoteChanges)
    .leftJoin(users, eq(users.id, brandNoteChanges.changedBy))
    .where(eq(brandNoteChanges.noteId, noteId))
    .orderBy(asc(brandNoteChanges.changedAt), asc(brandNoteChanges.id));
  return rows.map((r) => ({ ...r, detail: NoteChangeDetail.parse(r.detail) }));
}

/** A connection that isn't the brand's (or is gone), in words. */
function foreignKeyProblem(e: unknown): unknown {
  const pg = postgresError(e);
  if (pg?.code !== "23503") return e;
  return new NoteError(
    pg.message.includes("connection")
      ? "That connection isn't one of this brand's"
      : "That brand isn't in this workspace",
  );
}
