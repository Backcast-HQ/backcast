// Tags v<version> and creates the GitHub release for every version that's missing one, each at
// the commit that set that version (scripts/release-plan.mjs). Run by .github/workflows/release.yml
// on every push to main, before the changesets step, and again as that step's publish script.
// A run that was cancelled or failed is made up by the next one; versions that have a tag are
// skipped, so running it twice changes nothing.
// With --dry-run it prints the tags it would create, and where, and changes nothing.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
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

const changelog = existsSync("apps/web/CHANGELOG.md")
  ? readFileSync("apps/web/CHANGELOG.md", "utf8")
  : "";

for (const { tag, version, commit, latest } of plan) {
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
if (dryRun) console.log("Dry run: no tag or release created.");
