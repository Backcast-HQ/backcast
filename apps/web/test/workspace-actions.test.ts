// Every change to a workspace goes through the read-only guard (lib/workspace-action.ts for server
// actions, readOnly in lib/workspace-access.ts for API routes). This reads the source, so a new
// action or route that skips the guard fails here until it uses it or is listed below with why.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const WEB = join(import.meta.dirname, "..");

/** Server actions that change no workspace, so the guard doesn't apply. File: action names. */
const NOT_WORKSPACE_ACTIONS: Record<string, string[]> = {
  // Joining the demo workspace, which anyone signed in may do while it's loaded; and noting that
  // the person closed the walkthrough, on their own account, in no workspace.
  "app/(app)/actions.ts": ["openDemo", "walkthroughDone"],
  // Makes a new workspace; there's none to be read only yet.
  "app/(app)/create-actions.ts": ["createWorkspaceAction"],
  // Signing in, up and out.
  "app/(auth)/actions.ts": ["continueWithEmail", "signIn", "signUp", "signOut", "signInWith"],
  // The person's own account, in no workspace.
  "app/(app)/account/actions.ts": ["savePassword", "removeWay", "addWay", "signInAgain"],
  // A new password, for someone signed out.
  "app/(auth)/forgot-password/actions.ts": ["forgotPassword"],
  "app/(auth)/reset-password/actions.ts": ["openReset", "resetPassword"],
  "app/(auth)/confirm-address/actions.ts": [
    "openConfirmation",
    "confirmAddress",
    "openDisowned",
    "setOwnPassword",
  ],
  // Signing in with Google or Microsoft to an account that's there already.
  "app/(auth)/sign-in/account/actions.ts": [
    "heldWithPassword",
    "heldAsOwner",
    "mailLink",
    "followLink",
  ],
  // Joining a workspace by invitation. Being read only doesn't stop people joining it.
  "app/(auth)/invite/[token]/actions.ts": ["acceptInvite"],
  // Ending a session as a member (ADR 0030): the browser's own session, in no workspace.
  "app/(auth)/operate-as/actions.ts": ["endOperateAsAction"],
  // The report builder's live preview: reads a page of the draft and saves nothing, which
  // read-only workspaces keep, as they keep the report itself.
  "app/(app)/w/[slug]/b/[brandId]/reports/preview-action.tsx": ["previewReportAction"],
};

/** API routes that make no change a member asks for in a workspace. Path: why. */
const NOT_WORKSPACE_WRITES: Record<string, string> = {
  "app/api/auth/[...all]/route.ts": "Better Auth: accounts and sessions, not a workspace",
  "app/api/signed-in/route.ts": "who is signed in, for a host's own pages: nothing of a workspace",
  "app/api/health/route.ts": "reads nothing",
  "app/api/unsubscribe/[token]/route.ts":
    "a reader outside the workspace stops its email to them, which must always work",
  "app/(auth)/operate-as/[token]/start/route.ts":
    "opens a session as a member (ADR 0030): a browser's session, in no workspace",
  "app/(auth)/operate-as/clear/route.ts":
    "clears the cookie of a session as a member that's over (ADR 0030), in no workspace",
  "app/api/shopify/webhooks/[workspaceId]/[appId]/route.ts":
    "Shopify's privacy requests: honored whatever the workspace's state",
  "app/v1/openapi.json/route.ts": "the API's description",
  "app/v1/query/route.ts": "the read API, which read-only workspaces keep",
  "app/mcp/route.ts": "the MCP server's tools only read, which read-only workspaces keep",
  "app/api/assistant/route.ts":
    "asking writes only the person's own conversation and usage row, which read-only workspaces keep (ADR 0024)",
  "app/api/assistant/conversations/route.ts":
    "reads the person's own conversations, which read-only workspaces keep (ADR 0024)",
  "app/(app)/w/[slug]/b/[brandId]/reports/[reportId]/csv/route.ts":
    "a saved report module's numbers as CSV: reads only, which read-only workspaces keep",
  "app/(app)/w/[slug]/b/[brandId]/logo/[sha256]/route.ts":
    "a brand's logo for its team: reads only, which read-only workspaces keep",
  "app/r/[token]/logo/route.ts": "a brand's logo for a share link's page: reads only",
  "app/auth/sso/start/route.ts": "signing in through a provider, which a read-only workspace keeps",
  "app/auth/sso/acs/[providerId]/route.ts": "the same, coming back",
  "app/auth/sso/metadata/[providerId]/route.ts": "what a provider is set up from: reads only",
  "app/auth/start/route.ts":
    "a sign-in on its way to a custom domain, which a read-only workspace keeps",
  "app/auth/handoff/finish/route.ts": "signing in on a custom domain, the same",
  "app/r/[token]/frame-logo/route.ts": "a host's logo for a share link's page: reads only",
  "app/(app)/w/[slug]/frame-logo/route.ts": "a host's logo for a client: reads only",
};

/** Build output, installed packages and test results: not the app's source. */
const SKIP_DIRS = new Set(["node_modules", ".next", "test-results", "playwright-report", "test"]);

function files(dir: string, keep: (path: string) => boolean): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (SKIP_DIRS.has(name)) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path, keep);
    return keep(path) ? [relative(WEB, path)] : [];
  });
}

const source = (path: string) => readFileSync(join(WEB, path), "utf8");

describe("server actions", () => {
  const actionFiles = files(join(WEB, "app"), (p) => /\.tsx?$/.test(p)).filter((p) =>
    /^["']use server["'];?$/m.test(source(p)),
  );

  it("finds the action files", () => {
    expect(actionFiles.length).toBeGreaterThan(10);
  });

  it.each(actionFiles)("%s: every action is guarded or listed", (path) => {
    const text = source(path);
    // Only the file-level directive: an inline "use server" inside a function would be an action
    // this check can't see.
    expect(text.trimStart().startsWith('"use server"'), "directive at the top").toBe(true);
    expect(text.match(/["']use server["']/g)?.length, "one directive").toBe(1);
    const allowed = new Set(NOT_WORKSPACE_ACTIONS[path] ?? []);
    const unguarded: string[] = [];
    for (const line of text.split("\n")) {
      if (!line.startsWith("export ")) continue;
      if (/^export (interface|type) /.test(line)) continue;
      const guarded = line.match(/^export const (\w+) = workspaceAction\(/);
      if (guarded) continue;
      const fn = line.match(/^export async function (\w+)\(/);
      if (fn?.[1] && allowed.has(fn[1])) continue;
      unguarded.push(line);
    }
    expect(unguarded, "wrap these in workspaceAction, or list them above with why").toEqual([]);
  });

  it("has no inline server actions elsewhere", () => {
    const other = files(WEB, (p) => /\.tsx?$/.test(p) && !/node_modules|\.next|\/test\//.test(p))
      .filter((p) => !actionFiles.includes(p))
      .filter((p) => /["']use server["']/.test(source(p)));
    expect(other).toEqual([]);
  });
});

describe("API routes", () => {
  const routes = files(join(WEB, "app"), (p) => /\/route\.ts$/.test(p));

  it.each(routes)("%s: checks read-only access or is listed", (path) => {
    if (NOT_WORKSPACE_WRITES[path]) return;
    expect(source(path), "call readOnly(ctx.workspace) before changing anything").toMatch(
      /readOnly\(/,
    );
  });

  it("lists no routes that are gone", () => {
    for (const path of Object.keys(NOT_WORKSPACE_WRITES)) expect(routes).toContain(path);
  });
});
