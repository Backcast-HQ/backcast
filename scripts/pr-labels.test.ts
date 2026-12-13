import { describe, expect, it } from "vitest";
import { afterText, contentLabels } from "./pr-labels.mjs";

/** The patch GitHub shows for a new file: every line added. */
const added = (text: string) => {
  const lines = text.split("\n");
  return [`@@ -0,0 +1,${lines.length} @@`, ...lines.map((l) => `+${l}`)].join("\n");
};

const changeset = (body: string) => `---\n"@backcast/web": patch\n---\n\n${body}`;

describe("afterText", () => {
  it("keeps added and unchanged lines and drops removed ones", () => {
    const patch = [
      "@@ -1,3 +1,3 @@",
      " one",
      "-two",
      "+deux",
      " three",
      "\\ No newline at end of file",
    ];
    expect(afterText(patch.join("\n"))).toBe("one\ndeux\nthree");
  });
});

describe("contentLabels", () => {
  it("labels security when a changeset has a Security paragraph", () => {
    const patch = added(
      changeset(
        "Share links check their expiry.\n\nSecurity: fixes a link that outlived its expiry.",
      ),
    );
    expect(
      contentLabels([{ filename: ".changeset/share-expiry.md", status: "added", patch }]),
    ).toEqual(["security"]);
  });

  it("finds a Security paragraph that starts a changeset", () => {
    const patch = added(changeset("Security: rate limits apply to sign-in."));
    expect(contentLabels([{ filename: ".changeset/a.md", status: "added", patch }])).toEqual([
      "security",
    ]);
  });

  it("doesn't label `Security: none`, a mention in passing, or a changeset with none", () => {
    const files = [
      { filename: ".changeset/a.md", status: "added", patch: added(changeset("Security: none")) },
      {
        filename: ".changeset/b.md",
        status: "added",
        patch: added(changeset("Explains the Security: paragraph in the docs.")),
      },
      { filename: ".changeset/c.md", status: "added", patch: added(changeset("Faster sync.")) },
    ];
    expect(contentLabels(files)).toEqual([]);
  });

  it("reads the frontmatter as frontmatter, not a Security paragraph", () => {
    const patch = added('---\n"@backcast/web": patch\n---\n\nA fix.');
    expect(contentLabels([{ filename: ".changeset/a.md", status: "added", patch }])).toEqual([]);
  });

  it("ignores Security paragraphs outside changesets and in removed changesets", () => {
    const body = added(changeset("Security: a fix."));
    const files = [
      { filename: "docs/security.md", status: "added", patch: body },
      { filename: ".changeset/nested/a.md", status: "added", patch: body },
      { filename: ".changeset/README.md", status: "modified", patch: body },
      { filename: ".changeset/old.md", status: "removed", patch: body },
    ];
    expect(contentLabels(files)).toEqual([]);
  });

  it("labels contract when a migration touches the raw, wh or agg schema", () => {
    const sql = [
      "alter table wh.ad_campaign_daily add column reach bigint;",
      'create table "agg".brand_daily (x int);',
      "create schema if not exists raw;",
    ];
    for (const line of sql) {
      const patch = added(`-- a change\n${line}`);
      const file = { filename: "packages/db/migrations/0060_reach/up.sql", status: "added", patch };
      expect(contentLabels([file])).toEqual(["contract"]);
    }
  });

  it("labels contract when a migration removes a warehouse line", () => {
    const patch = "@@ -1,2 +1,1 @@\n select 1;\n-drop table wh.x;";
    const file = { filename: "packages/db/migrations/0060_a/down.sql", status: "modified", patch };
    expect(contentLabels([file])).toEqual(["contract"]);
  });

  it("doesn't label a migration that only touches app tables, or a word ending in raw", () => {
    const patch = added(
      "create table public.reports (id uuid);\nselect draw.x from draw;\n-- the raw data stays",
    );
    const file = { filename: "packages/db/migrations/0060_reports/up.sql", status: "added", patch };
    expect(contentLabels([file])).toEqual([]);
  });

  it("ignores warehouse names outside migrations, and only reads changed lines", () => {
    const files = [
      {
        filename: "packages/db/src/reports.ts",
        status: "modified",
        patch: added("sql`select * from wh.x`"),
      },
      {
        filename: "packages/db/migrations/0060_a/up.sql",
        status: "modified",
        patch:
          "@@ -1,2 +1,3 @@\n select * from wh.x;\n+-- a comment\n grant select on public.y to app;",
      },
    ];
    expect(contentLabels(files)).toEqual([]);
  });

  it("labels contract when a migration names a warehouse schema as a string", () => {
    for (const line of [
      "where n.nspname in ('public', 'raw', 'wh', 'agg')",
      "if schema_name not in ('raw','wh','agg') then",
    ]) {
      const file = {
        filename: "packages/db/migrations/0060_a/up.sql",
        status: "added",
        patch: added(line),
      };
      expect(contentLabels([file])).toEqual(["contract"]);
    }
  });

  it("doesn't count a warehouse table named only in a SQL comment", () => {
    const patch = added(
      "create table public.x (\n  action_id text -- wh.ad_conversion_actions.action_id\n);",
    );
    const file = { filename: "packages/db/migrations/0060_a/up.sql", status: "added", patch };
    expect(contentLabels([file])).toEqual([]);
  });

  it("labels contract for a migration whose diff GitHub left out", () => {
    const file = {
      filename: "packages/db/migrations/0060_big/up.sql",
      status: "added",
      changes: 9000,
    };
    expect(contentLabels([file])).toEqual(["contract"]);
  });

  it("doesn't label a migration that's only renamed", () => {
    const file = {
      filename: "packages/db/migrations/0061_a/up.sql",
      status: "renamed",
      changes: 0,
    };
    expect(contentLabels([file])).toEqual([]);
  });

  it("returns each label once, sorted", () => {
    const files = [
      { filename: ".changeset/a.md", status: "added", patch: added(changeset("Security: one.")) },
      { filename: ".changeset/b.md", status: "added", patch: added(changeset("Security: two.")) },
      {
        filename: "packages/db/migrations/0060_a/up.sql",
        status: "added",
        patch: added("drop table wh.x;"),
      },
    ];
    expect(contentLabels(files)).toEqual(["contract", "security"]);
  });
});
