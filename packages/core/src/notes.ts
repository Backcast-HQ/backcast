// A brand's notes (ADR 0053, section 2): text a person pins to a day or a run of days, shown as a
// flag on the brand's charts. Internal unless shared; a shared note is shown to anyone the brand
// reports to. A note's text is data, never instructions to the assistant.
import { z } from "zod";

/** The longest a note's text may be. */
export const MAX_NOTE_LENGTH = 500;
/** The longest run of days one note covers, after its first. */
export const MAX_NOTE_SPAN_DAYS = 366;

const DAY_MS = 86_400_000;
const daysFrom = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);

/** What the Notes list's form, a chart's "Add a note" and a note draft save. */
export const NoteInput = z
  .object({
    /** The day, in the brand's reporting time zone. */
    date: z.iso.date(),
    /** The last day of a run of days, inclusive, such as a sale's; absent or null for one day. */
    through: z.iso.date().nullable().optional(),
    text: z
      .string()
      .trim()
      .min(1, "Write the note")
      .max(MAX_NOTE_LENGTH, `A note is at most ${MAX_NOTE_LENGTH} characters`),
    /** Shown to anyone the brand reports to; otherwise only to the team. Default: internal. */
    shared: z.boolean().default(false),
    /** Only on charts of this connection (one of the brand's); absent or null: every chart. */
    connection_id: z.guid().nullable().optional(),
    /** Only on charts of this campaign of the connection, by the platform's id. */
    campaign_id: z.string().trim().min(1).max(200).nullable().optional(),
  })
  .strict()
  .refine((n) => !n.through || n.through > n.date, {
    message: "The last day comes after the first",
    path: ["through"],
  })
  .refine((n) => !n.through || daysFrom(n.date, n.through) <= MAX_NOTE_SPAN_DAYS, {
    message: `A note covers at most ${MAX_NOTE_SPAN_DAYS + 1} days`,
    path: ["through"],
  })
  .refine((n) => !n.campaign_id || n.connection_id, {
    message: "A campaign is picked with its connection",
    path: ["campaign_id"],
  });
export type NoteInput = z.input<typeof NoteInput>;
export type NoteValues = z.output<typeof NoteInput>;

/** A note as its change log records it: what it said, when, where and to whom. */
export const NoteSnapshot = z
  .object({
    date: z.iso.date(),
    through: z.iso.date().nullable(),
    text: z.string(),
    shared: z.boolean(),
    connection_id: z.guid().nullable(),
    campaign_id: z.string().nullable(),
  })
  .strict();
export type NoteSnapshot = z.infer<typeof NoteSnapshot>;

/** One entry in a note's change log. */
export const NoteChangeDetail = z.discriminatedUnion("action", [
  z.object({ action: z.literal("created"), note: NoteSnapshot }).strict(),
  z.object({ action: z.literal("edited"), before: NoteSnapshot, after: NoteSnapshot }).strict(),
  z.object({ action: z.literal("deleted"), note: NoteSnapshot }).strict(),
]);
export type NoteChangeDetail = z.infer<typeof NoteChangeDetail>;
