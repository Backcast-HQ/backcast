// Tags v<version> and creates the GitHub release, once per version.
// Run by .github/workflows/release.yml after the Version Packages PR merges.
// With --dry-run it prints what it would do and changes nothing.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const dryRun = process.argv.includes("--dry-run");
const run = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8" }).trim();

const { version } = JSON.parse(readFileSync("apps/web/package.json", "utf8"));
const tag = `v${version}`;

if (version === "0.0.0") {
  console.log("Version is 0.0.0: nothing has been versioned yet, so nothing to release.");
  process.exit(0);
}

const exists = run("git", ["ls-remote", "--tags", "origin", `refs/tags/${tag}`]) !== "";
if (exists) {
  console.log(`${tag} already released; nothing to do.`);
  process.exit(0);
}

const changelog = existsSync("apps/web/CHANGELOG.md")
  ? readFileSync("apps/web/CHANGELOG.md", "utf8")
  : "";
const section = changelog.split(/^## /m).find((s) => s.startsWith(`${version}\n`)) ?? "";
const notes = section.replace(`${version}\n`, "").trim() || "No user-facing changes.";

console.log(`Release ${tag}\n\n${notes}`);
if (dryRun) {
  console.log("\nDry run: no tag or release created.");
  process.exit(0);
}

run("gh", [
  "release",
  "create",
  tag,
  "--target",
  run("git", ["rev-parse", "HEAD"]),
  "--title",
  tag,
  "--notes",
  notes,
]);
console.log(`Created ${tag}.`);
