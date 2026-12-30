// What asks who is signed in without asking for a workspace (ADR 0063). requireWorkspace and
// inWorkspace hold a sign-in to the one workspace it opens by themselves; everything else has to say
// here why someone held to one workspace gets nothing more from it. This reads the source, so a new
// caller fails until someone decides.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const WEB = join(import.meta.dirname, "..");

const ASKS: Record<string, string> = {
  // The sign-in itself.
  "lib/session.ts": "where onlyWorkspace is set",
  "lib/workspace.ts": "myWorkspaces answers only that workspace, and requireWorkspace starts there",
  "lib/held-next.ts": "goes only to that workspace",
  "app/auth/sso/start/route.ts": "their address, to pick the workspace's provider",
  // Refuse, or show, by onlyWorkspace.
  "app/(app)/page.tsx": "opens the one workspace: no list",
  "app/(app)/actions.ts": "openDemo refuses; walkthroughDone sets the person's own flag",
  "app/(app)/create-actions.ts": "refuses",
  "app/(app)/workspaces/new/page.tsx": "not found",
  "app/(app)/account/page.tsx": "says whose it is to change; nothing of the account shows",
  "app/(app)/account/actions.ts": "refuses",
  "app/(auth)/invite/[token]/actions.ts": "refuses",
  // Only whether anyone is signed in, or their name.
  "app/(app)/layout.tsx": "that someone is signed in",
  "components/signed-in-shell.tsx": "their name and address, in the menu",
  "app/(auth)/auth/refused/page.tsx": "their address, on the shared host",
  "app/(auth)/auth/sso/refused/page.tsx": "their address, on the shared host",
  "app/auth/handoff/page.tsx": "their address on the shared host, before they're switched from it",
  "app/(auth)/auth/sso-needed/page.tsx": "their address, on the shared host",
  "app/(auth)/invite/[token]/page.tsx": "whose invitation it is; accepting refuses",
  "app/(auth)/sign-in/page.tsx": "whether to skip the form",
  "app/(auth)/sign-up/page.tsx": "whether to skip the form",
  // Find the workspace with myWorkspaces.
  "app/api/assistant/route.ts": "the workspace comes from myWorkspaces",
  "app/api/assistant/conversations/route.ts": "the workspace comes from myWorkspaces",
};

/** Better Auth's own sessions, which a session held to one workspace isn't. */
const BETTER_AUTH: Record<string, string> = {
  "lib/session.ts": "the full sign-in, never asked on a custom domain",
  "lib/workspace-deletion.ts": "a recent full sign-in, or no deletion",
  "app/auth/handoff/finish/route.ts":
    "who is signed in here: to ask before signing them out, and as proof an account is theirs",
};

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx?$/.test(name) ? [relative(WEB, path)] : [];
  });
}
const sources = ["app", "lib", "components"].flatMap((dir) => files(join(WEB, dir)));
const calling = (pattern: RegExp) =>
  sources.filter((file) => pattern.test(readFileSync(join(WEB, file), "utf8"))).sort();

describe("what a sign-in reaches outside a workspace", () => {
  it("is decided for everything that asks who is signed in", () => {
    expect(calling(/\b(?:currentUser|requireUser|myWorkspaces)\(/)).toEqual(
      Object.keys(ASKS).sort(),
    );
  });

  it("is never Better Auth's session by another way", () => {
    expect(calling(/\.api\.getSession\(/)).toEqual(Object.keys(BETTER_AUTH).sort());
  });
});
