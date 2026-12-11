import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { planReleases, releaseNotes, taggedVersions, versionHistory } from "./release-plan.mjs";

const env = {
  ...process.env,
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.com",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
};

let dir: string;
let origin: string;
const git = (...args: string[]) =>
  execFileSync("git", args, { cwd: dir, env, encoding: "utf8" }).trim();

function writePackage(version: string, extra: Record<string, string> = {}) {
  writeFileSync(
    join(dir, "apps/web/package.json"),
    JSON.stringify({ name: "@backcast/web", version, ...extra }, null, 2),
  );
}
function commit(message: string) {
  git("add", "-A");
  git("commit", "-q", "-m", message);
  return git("rev-parse", "HEAD");
}

// History, oldest first:
//   init        0.0.0
//   v0.1.0      0.1.0   tagged: predates nothing, sets the floor
//   feature     0.1.0   (touches package.json, not the version)
//   v0.2.0      0.2.0   untagged: the run that should have tagged it was cancelled
//   side merge  0.2.0   (a merge commit whose second parent changed the file)
//   v0.3.0      0.3.0   tagged
//   v0.4.0      0.4.0   untagged: the current version
const commits: Record<string, string> = {};

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "release-plan-"));
  origin = mkdtempSync(join(tmpdir(), "release-plan-origin-"));
  execFileSync("git", ["init", "-q", "--bare", origin], { env });
  git("init", "-q", "-b", "main");
  git("remote", "add", "origin", origin);
  mkdirSync(join(dir, "apps/web"), { recursive: true });

  writePackage("0.0.0");
  commits.init = commit("init");
  writePackage("0.1.0");
  commits["0.1.0"] = commit("chore: version packages");
  writePackage("0.1.0", { description: "dependency bump" });
  commits.feature = commit("feat: something");
  writePackage("0.2.0", { description: "dependency bump" });
  commits["0.2.0"] = commit("chore: version packages");

  git("switch", "-q", "-c", "side");
  writePackage("0.2.0", { description: "changed on a side branch" });
  commit("side change");
  git("switch", "-q", "main");
  git("merge", "-q", "--no-ff", "-m", "merge side", "side");

  writePackage("0.3.0");
  commits["0.3.0"] = commit("chore: version packages");
  writePackage("0.4.0");
  commits["0.4.0"] = commit("chore: version packages");

  git("tag", "v0.1.0", commits["0.1.0"]);
  git("tag", "v0.3.0", commits["0.3.0"]);
  git("push", "-q", "origin", "main", "--tags");
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  rmSync(origin, { recursive: true, force: true });
});

describe("versionHistory", () => {
  it("finds the commit that first set each version, not later commits touching the file", () => {
    expect(versionHistory(dir)).toEqual([
      { version: "0.0.0", commit: commits.init },
      { version: "0.1.0", commit: commits["0.1.0"] },
      { version: "0.2.0", commit: commits["0.2.0"] },
      { version: "0.3.0", commit: commits["0.3.0"] },
      { version: "0.4.0", commit: commits["0.4.0"] },
    ]);
  });
});

describe("planReleases", () => {
  it("plans each untagged version at its own commit, oldest first, newest as latest", () => {
    const plan = planReleases({
      history: versionHistory(dir),
      tagged: taggedVersions(git("tag", "-l")),
      current: "0.4.0",
      head: commits["0.4.0"],
    });
    expect(plan).toEqual([
      { tag: "v0.2.0", version: "0.2.0", commit: commits["0.2.0"], latest: false },
      { tag: "v0.4.0", version: "0.4.0", commit: commits["0.4.0"], latest: true },
    ]);
  });

  const history = [
    { version: "0.0.0", commit: "a" },
    { version: "0.3.0", commit: "b" },
    { version: "0.4.0", commit: "c" },
    { version: "0.5.0", commit: "d" },
  ];

  it("never moves latest backwards when backfilling an older version", () => {
    const plan = planReleases({
      history,
      tagged: new Set(["0.3.0", "0.5.0"]),
      current: "0.5.0",
      head: "d",
    });
    expect(plan).toEqual([{ tag: "v0.4.0", version: "0.4.0", commit: "c", latest: false }]);
  });

  it("skips versions older than the oldest tag", () => {
    const plan = planReleases({ history, tagged: new Set(["0.4.0"]), current: "0.5.0", head: "d" });
    expect(plan.map((p) => p.tag)).toEqual(["v0.5.0"]);
  });

  it("releases only the current version when nothing is tagged yet", () => {
    const plan = planReleases({ history, tagged: new Set(), current: "0.5.0", head: "d" });
    expect(plan).toEqual([{ tag: "v0.5.0", version: "0.5.0", commit: "d", latest: true }]);
  });

  it("plans nothing when every version is tagged, or the version is 0.0.0", () => {
    expect(
      planReleases({
        history,
        tagged: new Set(["0.3.0", "0.4.0", "0.5.0"]),
        current: "0.5.0",
        head: "d",
      }),
    ).toEqual([]);
    expect(
      planReleases({
        history: [{ version: "0.0.0", commit: "a" }],
        tagged: new Set(),
        current: "0.0.0",
        head: "a",
      }),
    ).toEqual([]);
  });

  it("plans an uncommitted current version at HEAD", () => {
    const plan = planReleases({
      history,
      tagged: new Set(["0.3.0", "0.4.0", "0.5.0"]),
      current: "0.6.0",
      head: "d",
    });
    expect(plan).toEqual([{ tag: "v0.6.0", version: "0.6.0", commit: "d", latest: true }]);
  });
});

describe("taggedVersions", () => {
  it("reads ls-remote and git tag output, ignoring other tags", () => {
    const refs = ["abc\trefs/tags/v0.1.0", "def\trefs/tags/v0.2.0-rc.1", "v0.3.0", "other"];
    expect([...taggedVersions(refs.join("\n"))]).toEqual(["0.1.0", "0.3.0"]);
  });
});

describe("releaseNotes", () => {
  it("returns the version's changelog section", () => {
    const changelog = "# @backcast/web\n\n## 0.2.0\n\n- Two\n\n## 0.1.0\n\n- One\n";
    expect(releaseNotes(changelog, "0.1.0")).toBe("- One");
    expect(releaseNotes(changelog, "0.9.0")).toBe("No user-facing changes.");
  });
});

describe("release.mjs --dry-run", () => {
  it("prints the tags it would create and where, and creates none", () => {
    const out = execFileSync(
      "node",
      [fileURLToPath(new URL("./release.mjs", import.meta.url)), "--dry-run"],
      {
        cwd: dir,
        env,
        encoding: "utf8",
      },
    );
    expect(out).toContain(`Release v0.2.0 at ${commits["0.2.0"]}\n`);
    expect(out).toContain(`Release v0.4.0 at ${commits["0.4.0"]} (latest)`);
    // These commits were never pushed to GitHub, so CI either can't be read or has no run.
    expect(out).toMatch(
      new RegExp(`(Couldn't read CI|No CI run on a push to main) for ${commits["0.2.0"]}`),
    );
    expect(out).toContain("Dry run: no tag or release created.");
    expect(git("ls-remote", "--tags", "--refs", "origin")).not.toContain("v0.2.0");
  });
});
