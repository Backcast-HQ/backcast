import { describe, expect, it } from "vitest";
import {
  changesetBumps,
  MAX_BODY,
  nextVersion,
  readChangeset,
  releaseNotes,
} from "./release-pr-notes.mjs";

const changeset = (front: string, body: string) => `---\n${front}\n---\n\n${body}\n`;

describe("changesetBumps", () => {
  it("reads each package's bump, quoted or not", () => {
    expect(changesetBumps(changeset(`"@backcast/web": minor\n'@backcast/db': patch`, "x"))).toEqual(
      {
        "@backcast/web": "minor",
        "@backcast/db": "patch",
      },
    );
    expect(changesetBumps("no front matter")).toEqual({});
  });
});

describe("readChangeset", () => {
  it("takes the largest bump, sorts the packages and drops the checked-nothing paragraphs", () => {
    const read = readChangeset(
      changeset(
        `"@backcast/web": patch\n"@backcast/db": minor`,
        "A change.\n\nUpgrade: none.\n\nSecurity: none\n\nMore.",
      ),
    );
    expect(read).toEqual({
      bump: "minor",
      packages: ["@backcast/db", "@backcast/web"],
      body: "A change.\n\nMore.",
    });
  });
});

describe("nextVersion", () => {
  it("bumps the fixed group's version by the largest bump asked", () => {
    expect(nextVersion("0.18.0", ["patch", "minor"])).toBe("0.19.0");
    expect(nextVersion("0.18.2", ["patch"])).toBe("0.18.3");
    expect(nextVersion("0.18.2", ["major"])).toBe("1.0.0");
    expect(nextVersion("0.18.2", [])).toBe("0.18.2");
  });
});

describe("releaseNotes", () => {
  const changesets = [
    changeset(`"@backcast/web": patch`, "Fixes a label."),
    changeset(
      `"@backcast/web": minor\n"@backcast/docs": minor`,
      "Adds tabs.\nOn two lines.\n\nUpgrade: run the migration first.",
    ),
    changeset(`"@backcast/db": patch`, "Security: closes a hole.\n\nTightens a policy."),
  ];

  it("lists each change once, under its bump, with its packages, and the asks on top", () => {
    const notes = releaseNotes({ version: "0.19.0", packageCount: 46, changesets });
    expect(notes).toContain("Releases **0.19.0** of every Backcast package (46");
    expect(notes.indexOf("### Security")).toBeLessThan(notes.indexOf("### Upgrade notes"));
    expect(notes).toContain("- closes a hole.");
    expect(notes).toContain("- run the migration first.");
    expect(notes.indexOf("### Minor changes")).toBeLessThan(notes.indexOf("### Patch changes"));
    expect(notes).toContain("- Adds tabs.\n  On two lines.");
    expect(notes).toContain("<sub>`docs`, `web`</sub>");
    expect(notes.match(/Fixes a label\./g)).toHaveLength(1);
    expect(notes).not.toContain("### Major changes");
  });

  it("keeps only each change's first paragraph when the whole would pass GitHub's limit", () => {
    const long = Array.from({ length: 40 }, (_, i) =>
      changeset(`"@backcast/web": patch`, `Change ${i}.\n\n${"detail ".repeat(400)}`),
    );
    const notes = releaseNotes({ version: "0.19.0", packageCount: 46, changesets: long });
    expect(notes.length).toBeLessThanOrEqual(MAX_BODY);
    expect(notes).toContain("- Change 39.");
    expect(notes).not.toContain("detail detail");
    expect(notes).toContain("first paragraph here");
  });

  it("never passes the limit, cutting short as a last resort", () => {
    const huge = Array.from({ length: 200 }, (_, i) =>
      changeset(`"@backcast/web": patch`, `Change ${i}: ${"word ".repeat(200)}`),
    );
    const notes = releaseNotes({ version: "0.19.0", packageCount: 46, changesets: huge });
    expect(notes.length).toBeLessThanOrEqual(MAX_BODY);
    expect(notes).toContain("Cut short");
  });
});
