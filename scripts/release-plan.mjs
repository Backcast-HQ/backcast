// Works out which releases are missing: every version apps/web/package.json has been set to on
// main that has no v<version> tag yet, each at the commit that set it. Used by release.mjs; kept
// apart so it can be tested against a throwaway git repo.
import { execFileSync } from "node:child_process";

export const VERSION_FILE = "apps/web/package.json";

// stderr ignored: a commit where the file is missing is expected, and caught.
const git = (cwd, args) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

/** Compares two x.y.z versions: negative, zero or positive. */
export function compareVersions(a, b) {
  const pa = SEMVER.exec(a).slice(1).map(Number);
  const pb = SEMVER.exec(b).slice(1).map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

function versionAt(cwd, commit, file) {
  try {
    const { version } = JSON.parse(git(cwd, ["show", `${commit}:${file}`]));
    return typeof version === "string" ? version : null;
  } catch {
    // The file didn't exist at this commit, or wasn't valid JSON.
    return null;
  }
}

/**
 * Each version the file has held along HEAD's first-parent history, oldest first, with the
 * commit that first set it. First parent, so a merge counts as the commit on main that set it.
 */
export function versionHistory(cwd, file = VERSION_FILE) {
  const out = git(cwd, ["log", "--first-parent", "--reverse", "--format=%H", "HEAD", "--", file]);
  const history = [];
  const seen = new Set();
  let previous = null;
  for (const commit of out ? out.split("\n") : []) {
    const version = versionAt(cwd, commit, file);
    if (version && version !== previous && !seen.has(version)) {
      history.push({ version, commit });
      seen.add(version);
    }
    previous = version;
  }
  return history;
}

/** Versions that have a v<x.y.z> tag, from `git ls-remote --tags` or `git tag` output. */
export function taggedVersions(refs) {
  const versions = new Set();
  for (const line of refs.split("\n")) {
    const match = /(?:^|refs\/tags\/|\s)v(\d+\.\d+\.\d+)$/.exec(line.trim());
    if (match) versions.add(match[1]);
  }
  return versions;
}

/**
 * The releases to make, oldest first. A version gets one when it has no tag, is a plain x.y.z
 * other than 0.0.0, and is no older than the oldest tagged version: versions from before tagging
 * began are never released after the fact. With no tags at all, only the current version is.
 *
 * `current` is the version in the working tree. When no commit has set it yet (a dry run after
 * `changeset version`), it's planned at `head`, where the Version Packages PR will put it.
 *
 * `latest` is true only for the highest version of all, tagged or planned, so backfilling an
 * old release never moves "Latest" (or the :latest image) backwards.
 */
export function planReleases({ history, tagged, current, head }) {
  const entries = [...history];
  if (current && !entries.some((e) => e.version === current)) {
    entries.push({ version: current, commit: head });
  }
  const plain = entries.filter((e) => SEMVER.test(e.version) && e.version !== "0.0.0");
  const taggedPlain = [...tagged].filter((v) => SEMVER.test(v));
  const floor = taggedPlain.sort(compareVersions)[0];

  const planned = plain.filter((e) => {
    if (tagged.has(e.version)) return false;
    if (floor === undefined) return e.version === current;
    return compareVersions(e.version, floor) >= 0;
  });

  const highest = [...taggedPlain, ...planned.map((e) => e.version)].sort(compareVersions).at(-1);
  return planned
    .sort((a, b) => compareVersions(a.version, b.version))
    .map((e) => ({
      tag: `v${e.version}`,
      version: e.version,
      commit: e.commit,
      latest: e.version === highest,
    }));
}

/** The CHANGELOG.md section for a version, without its heading. */
export function releaseNotes(changelog, version) {
  const section = changelog.split(/^## /m).find((s) => s.startsWith(`${version}\n`)) ?? "";
  return section.replace(`${version}\n`, "").trim() || "No user-facing changes.";
}
