import { describe, expect, it } from "vitest";
import {
  actions,
  addVersionSection,
  changelogSection,
  changesetBody,
  changesetPackages,
  releaseUpgradeSection,
  sensitiveReasons,
  upgradeParagraphs,
  versionActions,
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

  it("keeps a section that's already there", () => {
    expect(addVersionSection(PAGE, "0.9.0", ["do a"])).toBe(PAGE);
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
