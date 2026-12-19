// A brand's notes as forms send them (ADR 0053): only a note's fields, blanks as none, and whether a
// draft was accepted as drafted.
import { describe, expect, it } from "vitest";
import { noteInputOf, sameNoteDraft } from "../lib/notes.ts";

describe("notes", () => {
  it("keeps only a note's fields, with blanks as none", () => {
    expect(
      noteInputOf({
        date: "2026-03-12",
        through: "",
        text: "Site migration",
        shared: "yes",
        connection_id: " ",
        extra: "dropped",
      }),
    ).toEqual({
      date: "2026-03-12",
      through: null,
      text: "Site migration",
      shared: true,
      connection_id: null,
      campaign_id: null,
    });
    expect(noteInputOf(null).shared).toBe(false);
  });

  it("tells a draft accepted as drafted from one changed first", () => {
    const draft = { date: "2026-03-12", text: "Site migration", shared: false };
    expect(sameNoteDraft(draft, noteInputOf({ ...draft, text: " Site migration " }))).toBe(true);
    expect(sameNoteDraft(draft, noteInputOf({ ...draft, shared: true }))).toBe(false);
  });
});
