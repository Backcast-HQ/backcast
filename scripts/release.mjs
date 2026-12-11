// Tags v<version> and creates the GitHub release for every version that's missing one, each at
// the commit that set that version (scripts/release-plan.mjs). Run by .github/workflows/release.yml
// on every push to main and after every CI run that passes on main, before the changesets step.
// A run that was cancelled or failed is made up by the next one; versions that have a tag are
// skipped, so running it twice changes nothing.
//
// A version is released only once CI passed on its commit (scripts/ci-gate.mjs). While that CI
// is running it waits; when CI failed, was cancelled or never ran, the version is held, the
// others still go ahead, and the script exits non-zero so the run shows red. Re-running CI on
// that commit until it passes starts a release run that makes the held release.
// With --dry-run it prints the tags it would create, where, and what CI says, and changes
// nothing and waits for nothing.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { WAIT_LIMIT_MS, describeCi, waitForCi } from "./ci-gate.mjs";
import {
  VERSION_FILE,
  planReleases,
  releaseNotes,
  taggedVersions,
  versionHistory,
} from "./release-plan.mjs";
import { releaseUpgradeSection, repositoryActions } from "./upgrade-notes.mjs";

const dryRun = process.argv.includes("--dry-run");
const run = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8" }).trim();
const cwd = process.cwd();

const { version: current } = JSON.parse(readFileSync(VERSION_FILE, "utf8"));
const tagged = taggedVersions(run("git", ["ls-remote", "--tags", "--refs", "origin", "v*"]));
const plan = planReleases({
  history: versionHistory(cwd),
  tagged,
  current,
  head: run("git", ["rev-parse", "HEAD"]),
});

if (plan.length === 0) {
  console.log(`Nothing to release: every version is tagged (current: v${current}).`);
  process.exit(0);
}

let repo = process.env.GITHUB_REPOSITORY;
// The release app's token has no Actions access; the job's own read-only token reads CI runs.
const readEnv = process.env.CI_READ_TOKEN
  ? { ...process.env, GH_TOKEN: process.env.CI_READ_TOKEN }
  : process.env;

/** Workflow runs started by a push to main for one commit, from the GitHub API. */
function listRuns(sha) {
  repo ??= run("gh", ["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"]);
  const out = execFileSync(
    "gh",
    [
      "api",
      "--method",
      "GET",
      `repos/${repo}/actions/runs`,
      "-f",
      `head_sha=${sha}`,
      "-f",
      "event=push",
      "-f",
      "branch=main",
      "-f",
      "per_page=100",
      "--jq",
      ".workflow_runs",
    ],
    { encoding: "utf8", env: readEnv },
  );
  return JSON.parse(out);
}

const changelog = existsSync("apps/web/CHANGELOG.md")
  ? readFileSync("apps/web/CHANGELOG.md", "utf8")
  : "";

// One wait for all versions together, so the job's timeout-minutes holds however many there are.
const deadline = Date.now() + WAIT_LIMIT_MS;
const held = [];
for (const { tag, version, commit, latest } of plan) {
  // Each version is gated on its own commit. Releasing a newer one while an older one is held
  // is safe: `latest` is worked out over every version, held ones too, so it never goes back.
  let ci;
  try {
    ci = await waitForCi({
      sha: commit,
      listRuns,
      now: Date.now,
      sleep,
      deadline,
      wait: !dryRun,
      log: console.log,
    });
    console.log(describeCi(tag, commit, ci, { dryRun }));
  } catch (error) {
    // A dry run still shows the plan when CI can't be read, such as outside GitHub.
    if (!dryRun) throw error;
    console.log(`Couldn't read CI for ${commit}, so can't say whether ${tag} would be released.`);
    ci = { state: "unknown" };
  }
  if (ci.state !== "passed") {
    held.push(tag);
    if (!dryRun) continue;
  }
  // Upgrade paragraphs from every package's CHANGELOG go first: a changeset that names only
  // @backcast/db never reaches the web app's CHANGELOG, which the rest of the notes come from.
  const upgrade = releaseUpgradeSection(repositoryActions(version));
  const notes = [upgrade, releaseNotes(changelog, version)].filter(Boolean).join("\n\n");
  console.log(`Release ${tag} at ${commit}${latest ? " (latest)" : ""}\n\n${notes}\n`);
  if (dryRun) continue;
  run("gh", [
    "release",
    "create",
    tag,
    "--target",
    commit,
    "--title",
    tag,
    "--notes",
    notes,
    `--latest=${latest}`,
  ]);
  console.log(`Created ${tag}.\n`);
}
if (dryRun) {
  console.log("Dry run: no tag or release created.");
} else if (held.length > 0) {
  console.error(`Not released until CI passes on their commits: ${held.join(", ")}.`);
  process.exit(1);
}
