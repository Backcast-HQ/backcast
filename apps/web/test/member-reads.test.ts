// A signed-in person's reads go through withMember, which holds them to their brands (ADR 0060).
// `withWorkspace` reads the whole workspace, so a page, action or tool that opened it for a person
// would show them every brand. This reads the source: each place that may open it is listed with
// who it reads for.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const WEB = join(import.meta.dirname, "..");
const SKIP_DIRS = new Set(["node_modules", ".next", "test-results", "playwright-report", "test"]);

/** File: who it reads the whole workspace for, never a signed-in member. */
const WHOLE_WORKSPACE: Record<string, string> = {
  "app/(app)/actions.ts": "adds someone to the demo workspace, before they're a member",
  "app/api/shopify/webhooks/[workspaceId]/[appId]/route.ts": "Shopify's privacy requests",
  "app/r/[token]/logo/route.ts": "a share link's one brand",
  "app/r/[token]/frame-logo/route.ts": "a share link's one brand, for its name",
  "lib/shared-view.ts": "a share link's one view",
  "lib/mcp/tools.ts": "asReader: an API key; a person goes through withMember beside it",
  "lib/query-api.ts": "an API key's query log row",
  "lib/support-services.ts": "a host's support staff, resending an invitation",
};

const PACKAGES = join(WEB, "../../packages");
/** The same for the packages a page, a plugin or the assistant reads through. */
const PACKAGES_WHOLE_WORKSPACE: Record<string, string> = {
  "db/src/activity.ts": "writes when a member was last active, in the background",
  "db/src/audit-gate.ts": "the workspace's address, to ask a host whether it keeps a log",
  "db/src/audit-sign-ins.ts":
    "writes an account's sign-ins to each of its workspaces' logs: the log is the workspace's, and shows them nothing",
  "db/src/audit.ts": "a host's plugin reading the log, which decides who may see it",
  "db/src/custom-hosts.ts": "the workspace's address, for the domain a host says is its own",
  "db/src/members.ts": "a workspace's own row, and making one",
  "db/src/operate-as-session.ts":
    "a host starting a session; the session itself reads as the member",
  "db/src/outside-mail.ts":
    "a plugin's email to people outside: the workspace's keys, to hash addresses",
  "db/src/plugin-mail.ts": "a plugin's email: whether the workspace takes changes",
  "db/src/plugin-shares.ts": "a plugin's list of published reports, and the links it makes",
  "db/src/reports.ts": "a host's plugin and the reports made from its templates",
  "report-run/src/published.ts": "a plugin's run of a published report, as a share link shows it",
  "report-run/src/summary.ts":
    "a plugin's summary of one: the workspace's AI settings, and its usage row under the plugin's name",
  "db/src/secrets/credentials.ts": "a sync's credentials",
  "db/src/sync-runs.ts": "a sync's record",
  "db/src/tenant.ts": "defines it",
};
/** Packages only the worker and the demo loader run. */
const NOT_FOR_PEOPLE = new Set(["warehouse", "demo", "connectors", "connectors-sdk", "mcp"]);

function files(dir: string, root = WEB): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (SKIP_DIRS.has(name) || name.startsWith("e2e")) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path, root);
    return /\.tsx?$/.test(path) ? [relative(root, path)] : [];
  });
}

describe("reads for a signed-in member", () => {
  it("never open the whole workspace, but for the places listed", () => {
    const opening = files(WEB).filter((path) =>
      /\bwithWorkspace\s*[(<]/.test(readFileSync(join(WEB, path), "utf8")),
    );
    expect(opening.sort()).toEqual(Object.keys(WHOLE_WORKSPACE).sort());
  });

  it("nor in the packages they read through", () => {
    const opening = readdirSync(PACKAGES)
      .filter((name) => !NOT_FOR_PEOPLE.has(name) && existsSync(join(PACKAGES, name, "src")))
      .flatMap((name) => files(join(PACKAGES, name, "src"), PACKAGES))
      .filter((path) => /\bwithWorkspace\s*[(<]/.test(readFileSync(join(PACKAGES, path), "utf8")));
    expect(opening.sort()).toEqual(Object.keys(PACKAGES_WHOLE_WORKSPACE).sort());
  });

  it("are never made through what a plugin does for the whole workspace", () => {
    // ADR 0059's services ask nothing about a person, so only the plugins get them, at startup.
    const naming = files(WEB).filter((path) =>
      /\b(publishedReports|runPublishedReport|summarizeReport|pluginShareLinkServices|pluginMailServices)\b/.test(
        readFileSync(join(WEB, path), "utf8"),
      ),
    );
    expect(naming).toEqual(["instrumentation.ts"]);
  });

  it("never open a membership without checking it", () => {
    // withMembership runs for someone who isn't a member too; withMember refuses them.
    const opening = files(WEB).filter((path) =>
      /\bwithMembership\b/.test(readFileSync(join(WEB, path), "utf8")),
    );
    expect(opening).toEqual([]);
  });
});
