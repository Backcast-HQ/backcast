// Everything that opens a workspace for a signed-in person asks whether it wants its identity provider
// (ADR 0064). requireWorkspace does; whatever finds the workspace itself has to ask too, or say here
// why not. This reads the source, so a new way in fails until someone decides.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const WEB = join(import.meta.dirname, "..");
/** Uses myWorkspaces, and opens none of them. */
const ONLY_NAMES: Record<string, string> = {
  "app/(app)/page.tsx": "lists their names; each link leads to requireWorkspace",
  "lib/held-next.ts": "where a sign-in's own workspace is",
};

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx?$/.test(name) ? [relative(WEB, path)] : [];
  });
}
const read = (file: string) => readFileSync(join(WEB, file), "utf8");

describe("a workspace that asks for its provider", () => {
  it("asks wherever it can be opened", () => {
    const finding = ["app", "lib", "components"]
      .flatMap((dir) => files(join(WEB, dir)))
      .filter((file) => /\b(?:myWorkspaces|workspacesForUser)\(/.test(read(file)));
    expect(finding).toContain("lib/workspace.ts");
    const silent = finding.filter((file) => !/await ssoMissing\(/.test(read(file)));
    expect(silent.sort()).toEqual(Object.keys(ONLY_NAMES).sort());
  });
});
