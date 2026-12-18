import { describe, expect, it } from "vitest";
import {
  actions,
  addVersionSection,
  changelogSection,
  changesetBody,
  changesetPackages,
  isSecurityRelease,
  releaseSecuritySection,
  releaseUpgradeSection,
  SECURITY_MARKER,
  securityParagraphs,
  sensitiveReasons,
  upgradeParagraphs,
  versionActions,
  versionSecurityNotes,
} from "./upgrade-notes.mjs";

describe("upgradeParagraphs", () => {
  it("finds an Upgrade paragraph in a changeset, joining its lines", () => {
    const body = [
      "Email alerts for failing syncs.",
      "",
      "Upgrade: set `BACKCAST_SMTP_URL` on the worker",
      "too, or alerts are only logged.",
      "",
      "More detail.",
    ].join("\n");
    expect(upgradeParagraphs(body)).toEqual([
      "set `BACKCAST_SMTP_URL` on the worker too, or alerts are only logged.",
    ]);
  });

  it("finds them indented under a CHANGELOG bullet, and stops at the next bullet", () => {
    const section = [
      "### Minor Changes",
      "",
      "- abc1234: One thing.",
      "",
      "  Upgrade: run the backfill.",
      "- def5678: Another.",
      "  Upgrade: none",
    ].join("\n");
    expect(upgradeParagraphs(section)).toEqual(["run the backfill.", "none"]);
  });

  it("finds one that starts a CHANGELOG entry", () => {
    const section = "- abc1234: Upgrade: run the backfill\n  first.\n- def5678: Other.";
    expect(upgradeParagraphs(section)).toEqual(["run the backfill first."]);
  });

  it("ignores a paragraph that only mentions upgrading", () => {
    expect(upgradeParagraphs("Nothing to do when you upgrade: Upgrade later.")).toEqual([]);
  });
});

describe("actions", () => {
  it("drops none and duplicates", () => {
    expect(actions(["none", "None.", "do a", "do a", "do b"])).toEqual(["do a", "do b"]);
  });

  it("drops none followed by why, but not a sentence that starts with the word", () => {
    expect(
      actions([
        "none. The migration runs on start.",
        "None. Existing keys can't draft.",
        "nonetheless, set BACKCAST_X.",
      ]),
    ).toEqual(["nonetheless, set BACKCAST_X."]);
  });
});

const WEB = `# @backcast/web

## 0.10.0

### Minor Changes

- aaa: Web change.

  Upgrade: set \`BACKCAST_X\`.

## 0.9.0

- bbb: Old.

  Upgrade: old action.
`;
const DB = `# @backcast/db

## 0.10.0

### Patch Changes

- ccc: Role change.

  Upgrade: upgrade every database on the server together.
- ddd: Nothing.

  Upgrade: none
`;

describe("versionActions", () => {
  it("reads one version's section from every CHANGELOG", () => {
    expect(changelogSection(WEB, "0.9.0")).toContain("old action");
    expect(changelogSection(WEB, "0.8.0")).toBe("");
    expect(versionActions([WEB, DB], "0.10.0")).toEqual([
      "set `BACKCAST_X`.",
      "upgrade every database on the server together.",
    ]);
    expect(versionActions([DB], "0.9.0")).toEqual([]);
  });
});

describe("releaseUpgradeSection", () => {
  it("is empty when nothing is asked, and lists the actions otherwise", () => {
    expect(releaseUpgradeSection([])).toBe("");
    const section = releaseUpgradeSection(["do a"]);
    expect(section).toMatch(/^### Upgrade notes\n\n- do a\n/);
    expect(section).toContain("https://docs.backcasthq.com/get-started/upgrade-notes");
  });
});

describe("security releases", () => {
  const SECURE = `# @backcast/web

## 0.13.0

### Patch Changes

- abc1234: Share links check their expiry on every request.

  Security: fixes a share link that kept working after it expired.

- def5678: Faster charts.

## 0.12.0

### Patch Changes

- 1234567: Security: none
`;

  it("finds Security paragraphs the way it finds Upgrade ones", () => {
    expect(securityParagraphs("Fix.\n\nSecurity: fixes a\nleak.\n\nMore.")).toEqual([
      "fixes a leak.",
    ]);
    expect(securityParagraphs("Mentions security: in passing.")).toEqual([]);
    // An Upgrade paragraph isn't a Security one, nor the other way round.
    expect(upgradeParagraphs("Security: fixes a leak.")).toEqual([]);
  });

  it("reads a version's notes from every CHANGELOG, without none", () => {
    expect(versionSecurityNotes([SECURE], "0.13.0")).toEqual([
      "fixes a share link that kept working after it expired.",
    ]);
    expect(versionSecurityNotes([SECURE], "0.12.0")).toEqual([]);
  });

  it("opens a security release's notes with the marker the update check reads", () => {
    expect(releaseSecuritySection([])).toBe("");
    const section = releaseSecuritySection(["fixes a leak."]);
    // The worker's update check matches this exact line: it must never change.
    expect(SECURITY_MARKER).toBe("<!-- backcast:security-release -->");
    expect(section.split("\n")[0]).toBe(SECURITY_MARKER);
    expect(section).toContain("**Security release.**");
    expect(section).toContain("https://docs.backcasthq.com/get-started/upgrading");
    expect(section).toContain("> - fixes a leak.");
    expect(isSecurityRelease(`${section}\n\n### Patch Changes`)).toBe(true);
  });

  it("tells a marked release from an ordinary one", () => {
    expect(isSecurityRelease("### Patch Changes\n\n- abc: Faster charts.")).toBe(false);
    // Added by hand to a published release, with stray spaces or Windows line endings.
    expect(isSecurityRelease(`  ${SECURITY_MARKER}\r\nFixed.`)).toBe(true);
    // Only a line of its own counts, not a mention.
    expect(isSecurityRelease(`See \`${SECURITY_MARKER}\` in CONTRIBUTING.md.`)).toBe(false);
  });
});

const PAGE = `---
title: Upgrade notes
---

Intro.

## 0.9.0

**No action needed.**
`;

describe("addVersionSection", () => {
  it("adds the version above the newest one", () => {
    const next = addVersionSection(PAGE, "0.10.0", ["do a", "do b"]);
    expect(next).toBe(
      PAGE.replace("## 0.9.0", "## 0.10.0\n\n**Action needed:**\n\n- do a\n- do b\n\n## 0.9.0"),
    );
  });

  it("says no action is needed when none is asked", () => {
    expect(addVersionSection(PAGE, "0.10.0", [])).toContain(
      "## 0.10.0\n\n**No action needed.**\n\n## 0.9.0",
    );
  });

  it("says a security release is one, above what it asks", () => {
    expect(addVersionSection(PAGE, "0.10.0", [], ["fixes a leak."])).toContain(
      "## 0.10.0\n\n**Security release.** This version fixes security issues; upgrade as soon " +
        "as you can.\n\n- fixes a leak.\n\n**No action needed.**\n\n## 0.9.0",
    );
  });

  it("keeps a section that's already there", () => {
    expect(addVersionSection(PAGE, "0.9.0", ["do a"])).toBe(PAGE);
  });

  it("makes a hand-written Next version section the version's, keeping its text", () => {
    const page = PAGE.replace("## 0.9.0", "## Next version\n\nRun the new migration.\n\n## 0.9.0");
    expect(addVersionSection(page, "0.10.0", [])).toBe(
      PAGE.replace("## 0.9.0", "## 0.10.0\n\nRun the new migration.\n\n## 0.9.0"),
    );
  });

  it("puts the generated lists above a Next version section's own text", () => {
    const page = PAGE.replace("## 0.9.0", "## Next version\n\nRun the new migration.\n\n## 0.9.0");
    expect(addVersionSection(page, "0.10.0", ["do a"], ["fixes a leak."])).toBe(
      PAGE.replace(
        "## 0.9.0",
        "## 0.10.0\n\n**Security release.** This version fixes security issues; upgrade as soon " +
          "as you can.\n\n- fixes a leak.\n\n**Action needed:**\n\n- do a\n\n" +
          "Run the new migration.\n\n## 0.9.0",
      ),
    );
  });

  it("drops a hand-written No action needed when changesets ask for an action", () => {
    const page = "## Next version\n\n**No action needed.** Upgrade as usual.\n\n## 0.1.0\n";
    expect(addVersionSection(page, "0.2.0", ["do a"])).toBe(
      "## 0.2.0\n\n**Action needed:**\n\n- do a\n\nUpgrade as usual.\n\n## 0.1.0\n",
    );
  });

  it("keeps dollar signs in the generated lists as written", () => {
    expect(addVersionSection("## Next version\n\nT\n", "0.2.0", ["cost $& and $'x'"])).toBe(
      "## 0.2.0\n\n**Action needed:**\n\n- cost $& and $'x'\n\nT\n",
    );
  });

  it("says no action is needed when an empty Next version section becomes the version's", () => {
    expect(addVersionSection("Intro\n\n## Next version\n\n## 0.1.0\n", "0.2.0", [])).toBe(
      "Intro\n\n## 0.2.0\n\n**No action needed.**\n\n## 0.1.0\n",
    );
  });

  it("refuses a page with two Next version sections", () => {
    expect(() =>
      addVersionSection("## Next version\n\nA\n\n## Next version\n\nB\n", "0.2.0", []),
    ).toThrow(/more than one/);
  });

  it("adds the first section to a page with none", () => {
    expect(addVersionSection("Intro.\n", "0.1.0", [])).toBe(
      "Intro.\n\n## 0.1.0\n\n**No action needed.**\n",
    );
  });
});

describe("sensitiveReasons", () => {
  const known = new Set(["BACKCAST_FX", "DATABASE_URL"]);
  const file = (path: string, added: string[] = [], content: string | null = "") => ({
    path,
    content,
    added,
  });

  it("flags docker/, the Dockerfile and role setup", () => {
    expect(
      sensitiveReasons(
        [file("docker/compose.yml"), file("Dockerfile"), file("packages/db/src/roles.ts")],
        known,
      ),
    ).toEqual([
      "changes docker/compose.yml",
      "changes Dockerfile",
      "changes packages/db/src/roles.ts",
    ]);
  });

  it("flags a migration that changes roles or database grants, not one that grants on tables", () => {
    const role = "alter role backcast_system nobypassrls;";
    const member = "grant backcast_system to current_user;";
    const schema = "grant usage on schema wh to backcast_app;";
    const tables = "create table t (id int);\ngrant select, insert on t to backcast_app;";
    const up = (n: string) => `packages/db/migrations/${n}/up.sql`;
    expect(
      sensitiveReasons(
        [
          file(up("0040_a"), [], role),
          file(up("0041_b"), [], member),
          file(up("0042_c"), [], schema),
          file(up("0043_d"), [], tables),
          file("packages/db/migrations/0044_e/down.sql", [], role),
        ],
        known,
      ),
    ).toEqual([
      `${up("0040_a")} changes database roles or grants`,
      `${up("0041_b")} changes database roles or grants`,
      `${up("0042_c")} changes database roles or grants`,
    ]);
  });

  it("flags a new environment variable in runtime code, once, but not tests or known ones", () => {
    expect(
      sensitiveReasons(
        [
          file("apps/web/lib/x.ts", ["const a = env.BACKCAST_NEW_THING;", "env.BACKCAST_FX"]),
          file("apps/worker/src/y.ts", ["process.env.BACKCAST_NEW_THING"]),
          file("apps/web/test/x.test.ts", ["env.BACKCAST_TEST_ONLY"]),
          file("apps/web/e2e/z.spec.ts", ["env.BACKCAST_SPEC_ONLY"]),
          file("apps/web/lib/clock.ts", ["env.BACKCAST_E2E_LATER"]),
          file("apps/docs/content/docs/a.mdx", ["BACKCAST_DOCS_ONLY"]),
        ],
        known,
      ),
    ).toEqual(["reads a new environment variable, BACKCAST_NEW_THING"]);
  });

  it("finds nothing in an ordinary change", () => {
    expect(sensitiveReasons([file("apps/web/lib/x.ts", ["const a = 1;"])], known)).toEqual([]);
  });
});

describe("changesetPackages", () => {
  it("counts the packages in the front matter", () => {
    expect(
      changesetPackages('---\n"@backcast/web": minor\n"@backcast/db": patch\n---\n\nX.\n'),
    ).toBe(2);
    expect(changesetPackages("---\n---\n\nUpgrade: do a.\n")).toBe(0);
    expect(changesetPackages("No front matter.\n")).toBe(0);
  });
});

describe("changesetBody", () => {
  it("drops the front matter", () => {
    expect(changesetBody('---\n"@backcast/web": minor\n---\n\nText.\n')).toBe("\nText.\n");
    expect(changesetBody("---\n---\n\nDocs only.\n")).toBe("\nDocs only.\n");
  });
});
