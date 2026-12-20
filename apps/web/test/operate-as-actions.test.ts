// What an operate-as session may run (ADR 0030). Each server action says so with workspaceAction's
// `operateAs` option, and with none it's refused in every session. This reads the source, so an
// action marked in a place a session must never reach fails here: members and roles, API keys,
// connection credentials (logins, workspace apps, the AI provider's key), share links, the
// person's own settings, and anything that deletes.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { handleMcp } from "../lib/mcp/handler.ts";

const WEB = join(import.meta.dirname, "..");
const W = "app/(app)/w/[slug]/";
const B = `${W}b/[brandId]/`;

/** Files no session may run anything in, read or write. */
const NEVER_FILES = [
  `${W}settings/members/actions.ts`,
  `${W}settings/api-keys/actions.ts`,
  `${W}settings/mcp/actions.ts`,
  `${W}settings/integrations/actions.ts`,
  `${W}settings/ai/actions.ts`,
  `${W}settings/notifications/actions.ts`,
  `${B}sharing/actions.ts`,
  `${B}connections/new/actions.ts`,
];
/** Names that delete something: never a session's, whatever the file. */
const DELETES = /delete|remove|revoke|discard/i;
/** The only actions a read-only session may run: they read and change nothing. */
const READS = ["previewDimension", "previewMetric", "reportHistoryAction", "unnamedLookupValues"];
/**
 * The only changes a session started with `write` may make: the brand's own setup and reporting.
 * Adding to this list is a security decision (ADR 0030). Left off on purpose: adding a brand (it
 * can cost the workspace money), a backfill (it spends the platforms' API allowance), sharing a
 * target or field with those reported to, copying fields across brands, and detaching a report
 * from its template.
 */
const WRITES = [
  "acceptFieldChange",
  "acceptFieldDraft",
  "acceptLookupDraft",
  "acceptMetricDraft",
  "acceptTargetDraft",
  "addEngagement",
  "addField",
  "addLookup",
  "addMetric",
  "addTarget",
  "addTemplateMetric",
  "archiveLookup",
  "archiveMetric",
  "changeBrandPart",
  "changeEfforts",
  "changeTargetValue",
  "checkPick",
  "copyLookup",
  "createReportAction",
  "duplicateReportAction",
  "editEffort",
  "editEngagement",
  "editMetric",
  "keepMineAction",
  "pausePick",
  "publishReportAction",
  "resetDashboardToType",
  "restoreReportAction",
  "saveBrandSettings",
  "saveCallRailLeads",
  "saveField",
  "saveLeadEvents",
  "saveLookup",
  "savePick",
  "savePurchaseActions",
  "saveReportAction",
  "saveSeoSettingsAction",
  "saveTemplateAction",
  "setCategory",
  "setConversionMetricAction",
  "setEngagementStatus",
  "setFieldEnabled",
  "setSwitch",
  "sourceCatalog",
  "syncNow",
  "undoLookupChange",
  "updateTemplateAction",
  "useTemplateProposalAction",
];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx?$/.test(name) ? [relative(WEB, path)] : [];
  });
}

/** Every workspaceAction in the app, with the file it's in and what it declares. */
function actions(): { file: string; name: string; use: string | null }[] {
  const found: { file: string; name: string; use: string | null }[] = [];
  for (const file of files(join(WEB, "app"))) {
    const text = readFileSync(join(WEB, file), "utf8");
    if (!text.trimStart().startsWith('"use server"')) continue;
    const starts = [...text.matchAll(/^export const (\w+) = workspaceAction\(/gm)];
    for (const [i, match] of starts.entries()) {
      const end = starts[i + 1]?.index ?? text.length;
      const body = text.slice(match.index, end);
      const use = /operateAs: "(read|write)"/.exec(body)?.[1] ?? null;
      found.push({ file, name: match[1] as string, use });
    }
  }
  return found;
}

describe("what a session may run", () => {
  const all = actions();

  it("finds the actions", () => {
    expect(all.length).toBeGreaterThan(40);
    for (const file of NEVER_FILES)
      expect(
        all.some((a) => a.file === file),
        file,
      ).toBe(true);
  });

  it("marks nothing in members, API keys, credentials, share links or own settings", () => {
    const marked = all.filter((a) => NEVER_FILES.includes(a.file) && a.use !== null);
    expect(marked).toEqual([]);
  });

  it("marks nothing that deletes", () => {
    expect(all.filter((a) => DELETES.test(a.name) && a.use !== null)).toEqual([]);
  });

  it("lets a read-only session run only the listed reads", () => {
    expect(
      all
        .filter((a) => a.use === "read")
        .map((a) => a.name)
        .sort(),
    ).toEqual(READS);
  });

  it("lets a session with write make only the listed changes", () => {
    expect(
      all
        .filter((a) => a.use === "write")
        .map((a) => a.name)
        .sort(),
    ).toEqual(WRITES);
  });
});

describe("the MCP server and the query API", () => {
  it("never take a session's cookie in place of an API key", async () => {
    const res = await handleMcp(
      new Request("http://localhost:3000/mcp", {
        method: "POST",
        headers: {
          cookie: "backcast-operate-as=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
          "content-type": "application/json",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
      { system: { authenticateApiKey: async () => null } } as never,
    );
    expect(res.status).toBe(401);
  });
});
