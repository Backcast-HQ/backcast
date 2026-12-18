// Upgrade notes from changesets. A changeset whose text has a paragraph starting "Upgrade:" says
// what a self-hosted install must do when it upgrades to the release that carries it; "Upgrade:
// none" says the author checked and nothing is needed. From those paragraphs:
//
//   node scripts/upgrade-notes.mjs write
//     After `changeset version`, in the Version Packages PR: adds the new version's section to
//     the docs' Upgrade notes page, listing every Upgrade paragraph in that version's CHANGELOG
//     sections, or "No action needed".
//   node scripts/upgrade-notes.mjs check <base> <head>
//     On a pull request: warns, never fails, when it changes something that can ask self-hosters
//     to act (docker/, the Dockerfile, role setup, a migration that changes roles or database
//     grants, a new environment variable) and none of its changesets has an Upgrade paragraph.
//
// release.mjs puts the same paragraphs at the top of the GitHub release. See CONTRIBUTING.md.
//
// A changeset whose text has a paragraph starting "Security:" marks the release that carries it as
// a security release. release.mjs then opens that release's notes with SECURITY_MARKER and a
// callout, and the upgrade notes page says so under the version. The marker is what an install
// looks for in GitHub's releases API to tell a security release apart (issue #192).
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const NOTES_PAGE = "apps/docs/content/docs/get-started/upgrade-notes.mdx";
export const NOTES_URL = "https://docs.backcasthq.com/get-started/upgrade-notes";
export const UPGRADING_URL = "https://docs.backcasthq.com/get-started/upgrading";
/**
 * Opens the notes of a release that fixes security issues. Installs look for this exact line, so it
 * must not change; a maintainer can also add it to a published release by hand.
 */
export const SECURITY_MARKER = "<!-- backcast:security-release -->";

const UPGRADE = /^Upgrade:\s*/;
const SECURITY = /^Security:\s*/;
// "none", alone or followed by why: "none. The migration runs on start." still asks nothing.
const NONE = /^none(?:\.|$)/i;
const CHANGELOG_ENTRY = /^[-*] [0-9a-f]{7,40}: /;

/**
 * The Upgrade paragraphs in a changeset or a CHANGELOG section, without the "Upgrade:" label and
 * with their lines joined. `none` is included, so callers can tell "checked" from "not said".
 */
export function upgradeParagraphs(text) {
  return labeledParagraphs(text, UPGRADE);
}

/**
 * The Security paragraphs in a changeset or a CHANGELOG section, without the "Security:" label,
 * read the same way as Upgrade paragraphs. `none` is included; `versionSecurityNotes` drops it.
 */
export function securityParagraphs(text) {
  return labeledParagraphs(text, SECURITY);
}

function labeledParagraphs(text, label) {
  const out = [];
  let current = null;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (current !== null) {
      if (line === "" || /^[-*] /.test(line) || line.startsWith("#")) {
        out.push(current);
        current = null;
      } else {
        current += ` ${line}`;
        continue;
      }
    }
    // A changeset that starts with its Upgrade line lands in a CHANGELOG as "- <commit>: Upgrade:".
    const text = line.replace(CHANGELOG_ENTRY, "");
    if (label.test(text)) current = text.replace(label, "");
  }
  if (current !== null) out.push(current);
  return out.map((p) => p.trim()).filter(Boolean);
}

/** The Upgrade paragraphs that ask for something: `none` left out, duplicates once. */
export function actions(paragraphs) {
  return [...new Set(paragraphs.filter((p) => !NONE.test(p)))];
}

/** A version's section of a CHANGELOG.md, without its heading; empty if it has none. */
export function changelogSection(changelog, version) {
  const section = changelog.split(/^## /m).find((s) => s.startsWith(`${version}\n`)) ?? "";
  return section.slice(version.length + 1);
}

/** Every action asked for in a version's sections across the given CHANGELOGs. */
export function versionActions(changelogs, version) {
  return actions(changelogs.flatMap((c) => upgradeParagraphs(changelogSection(c, version))));
}

/**
 * What a version's sections across the given CHANGELOGs say it fixes for security: `none` left
 * out, duplicates once. Any entry makes the version a security release.
 */
export function versionSecurityNotes(changelogs, version) {
  return actions(changelogs.flatMap((c) => securityParagraphs(changelogSection(c, version))));
}

/** The security callout that opens a GitHub release's notes, or "" for an ordinary release. */
export function releaseSecuritySection(securityNotes) {
  if (securityNotes.length === 0) return "";
  return [
    SECURITY_MARKER,
    "> [!CAUTION]",
    "> **Security release.** This version fixes security issues. Upgrade as soon as you can:",
    `> ${UPGRADING_URL}`,
    ">",
    ...securityNotes.map((n) => `> - ${n}`),
  ].join("\n");
}

/** Whether a GitHub release's notes mark it a security release: a line that's the marker. */
export function isSecurityRelease(notes) {
  return notes.split("\n").some((line) => line.trim() === SECURITY_MARKER);
}

/** The upgrade part of a GitHub release's notes, or "" when nothing is asked. */
export function releaseUpgradeSection(versionActionList) {
  if (versionActionList.length === 0) return "";
  return [
    "### Upgrade notes",
    "",
    ...versionActionList.map((a) => `- ${a}`),
    "",
    `See ${NOTES_URL} before upgrading.`,
  ].join("\n");
}

const NEXT_VERSION = /^## Next version[ \t]*$/m;

/**
 * The Upgrade notes page with a section for `version` added above the newest one. A page that
 * already has the section is returned unchanged, so a maintainer's own wording is kept. A
 * `## Next version` section, written by hand as changes land, becomes the version's section: the
 * generated security and action lists go above its text, which is kept as written.
 */
export function addVersionSection(page, version, versionActionList, securityNotes = []) {
  const heading = `## ${version}`;
  if (page.split("\n").some((line) => line.trim() === heading)) return page;
  const security =
    securityNotes.length === 0
      ? []
      : [
          "**Security release.** This version fixes security issues; upgrade as soon as you can.",
          "",
          ...securityNotes.map((n) => `- ${n}`),
          "",
        ];
  const actions =
    versionActionList.length === 0
      ? []
      : ["**Action needed:**", "", ...versionActionList.map((a) => `- ${a}`), ""];
  const next = page.match(new RegExp(NEXT_VERSION.source, "gm")) ?? [];
  if (next.length > 1) throw new Error(`${NOTES_PAGE} has more than one "## Next version".`);
  if (next.length === 1) {
    const start = page.search(NEXT_VERSION);
    const afterHeading = page.indexOf("\n", start) === -1 ? page.length : page.indexOf("\n", start);
    const rest = page.slice(afterHeading);
    const end = rest.search(/^## /m);
    let text = (end === -1 ? rest : rest.slice(0, end)).trim();
    // The hand-written text may open by saying nothing is needed; generated actions overrule it.
    if (actions.length > 0) text = text.replace(/^\*\*No action needed\.\*\*[ \t]*/, "").trim();
    const lead = [
      ...security,
      ...(actions.length === 0 && text === "" ? ["**No action needed.**"] : actions),
    ]
      .join("\n")
      .trimEnd();
    const section = [heading, lead, text].filter((part) => part !== "").join("\n\n");
    const tail = end === -1 ? "\n" : `\n\n${rest.slice(end)}`;
    return page.slice(0, start) + section + tail;
  }
  const body = [...security, ...(actions.length === 0 ? ["**No action needed.**"] : actions)]
    .join("\n")
    .trimEnd();
  const section = `${heading}\n\n${body}\n\n`;
  const at = page.search(/^## /m);
  if (at === -1) return `${page.trimEnd()}\n\n${section.trimEnd()}\n`;
  return page.slice(0, at) + section + page.slice(at);
}

// Changing these can change what a self-hosted install has to do.
const SENSITIVE_PATHS = [
  /^docker\//,
  /^Dockerfile$/,
  /^packages\/db\/src\/roles\.ts$/,
  /^packages\/db\/src\/cli\.ts$/,
];
// Role attributes and membership, and grants on a whole database or schema: the parts of a
// migration that reach past its own tables. Table grants to the app's roles are routine.
const ROLE_SQL =
  /\b(create|alter|drop)\s+role\b|\b(no)?bypassrls\b|\bgrant\s+backcast_\w+\s+to\b|\balter\s+default\s+privileges\b|\b(grant|revoke)\b[^;]*\bon\s+(database|schema)\b/i;
const MIGRATION_UP = /^packages\/db\/migrations\/[^/]+\/up\.sql$/;
const ENV_NAME = /\b(?:BACKCAST|DATABASE)_[A-Z][A-Z0-9_]*\b/g;
// Tests, docs and CI aren't what an install runs.
const NOT_RUNTIME =
  /(^|\/)(test|tests|e2e|__tests__|fixtures)\/|\.test\.[cm]?[jt]sx?$|\.mdx?$|^\.github\/|^\.changeset\/|playwright[^/]*\.config\.ts$/;

/**
 * Why a change may ask self-hosters to act, one line per reason, from the files it changes.
 * `files`: `{ path, content, added }`, where content is the file at head (null if deleted) and
 * added its added lines. `knownEnv`: environment variable names found anywhere at base.
 */
export function sensitiveReasons(files, knownEnv) {
  const reasons = [];
  const newEnv = new Set();
  for (const { path, content, added } of files) {
    if (SENSITIVE_PATHS.some((re) => re.test(path))) reasons.push(`changes ${path}`);
    else if (MIGRATION_UP.test(path) && content !== null && ROLE_SQL.test(content)) {
      reasons.push(`${path} changes database roles or grants`);
    }
    if (NOT_RUNTIME.test(path)) continue;
    for (const line of added) {
      for (const name of line.match(ENV_NAME) ?? []) {
        if (!knownEnv.has(name) && !name.startsWith("BACKCAST_E2E_")) newEnv.add(name);
      }
    }
  }
  for (const name of [...newEnv].sort()) reasons.push(`reads a new environment variable, ${name}`);
  return reasons;
}

/** How many packages a changeset's front matter names. */
export function changesetPackages(text) {
  const match = /^---\n((?:[\s\S]*?\n)?)---/.exec(text);
  return match
    ? match[1].split("\n").filter((l) => /^\s*["']?@?[\w/.-]+["']?\s*:/.test(l)).length
    : 0;
}

/** The body of a changeset file, after its front matter. */
export function changesetBody(text) {
  const match = /^---\n(?:[\s\S]*?\n)?---\n?/.exec(text);
  return match ? text.slice(match[0].length) : text;
}

const git = (args) =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).trim();

function changelogs() {
  const files = [];
  for (const root of ["apps", "packages", "packages/connectors"]) {
    if (!existsSync(root)) continue;
    for (const name of readdirSync(root)) {
      const file = join(root, name, "CHANGELOG.md");
      if (existsSync(file)) files.push(readFileSync(file, "utf8"));
    }
  }
  return files;
}

/** Every action the given version's CHANGELOG sections ask for, across the repository. */
export function repositoryActions(version) {
  return versionActions(changelogs(), version);
}

/** Every security note in the given version's CHANGELOG sections, across the repository. */
export function repositorySecurityNotes(version) {
  return versionSecurityNotes(changelogs(), version);
}

function write() {
  const { version } = JSON.parse(readFileSync("apps/web/package.json", "utf8"));
  const page = readFileSync(NOTES_PAGE, "utf8");
  const next = addVersionSection(
    page,
    version,
    repositoryActions(version),
    repositorySecurityNotes(version),
  );
  if (next === page) {
    console.log(`${NOTES_PAGE} already has ${version}.`);
    return;
  }
  writeFileSync(NOTES_PAGE, next);
  console.log(`Added ${version} to ${NOTES_PAGE}.`);
}

function check(base, head) {
  const range = `${base}...${head}`;
  const paths = git(["diff", "--name-only", "--no-renames", range]).split("\n").filter(Boolean);
  const files = paths.map((path) => {
    let content = null;
    try {
      content = git(["show", `${head}:${path}`]);
    } catch {
      // Deleted at head.
    }
    const diff = git(["diff", "--no-renames", "-U0", range, "--", path]);
    const added = diff
      .split("\n")
      .filter((l) => l.startsWith("+") && !l.startsWith("+++"))
      .map((l) => l.slice(1));
    return { path, content, added };
  });
  let knownText = "";
  try {
    knownText = git(["grep", "-ohE", "(BACKCAST|DATABASE)_[A-Z][A-Z0-9_]*", base, "--"]);
  } catch {
    // git grep exits 1 when nothing matches.
  }
  const knownEnv = new Set(knownText.match(ENV_NAME) ?? []);
  const reasons = sensitiveReasons(files, knownEnv);
  const changesets = files
    .filter((f) => /^\.changeset\/.+\.md$/.test(f.path) && !f.path.endsWith("README.md"))
    .filter((f) => f.content !== null);
  // A changeset that names no package goes into no CHANGELOG, so its actions, or its security
  // flag, would be lost.
  const lost = changesets.filter((f) => {
    const body = changesetBody(f.content);
    return (
      changesetPackages(f.content) === 0 &&
      (actions(upgradeParagraphs(body)).length > 0 || actions(securityParagraphs(body)).length > 0)
    );
  });
  for (const f of lost) {
    console.log(
      `::warning title=Upgrade notes,file=${f.path}::This changeset names no package, so its ` +
        "Upgrade or Security paragraph reaches no CHANGELOG, no upgrade notes and no release " +
        'notes. Name the package it changes, or "@backcast/web" for a change to docker/.',
    );
  }
  if (reasons.length === 0) {
    console.log("Nothing here usually asks self-hosters to act.");
    return;
  }
  const said = changesets.some((f) => upgradeParagraphs(changesetBody(f.content)).length > 0);
  console.log(`This PR ${reasons.join("; ")}.`);
  if (said) {
    console.log("A changeset has an Upgrade paragraph.");
    return;
  }
  console.log(
    "::warning title=Upgrade notes::This PR " +
      reasons.join("; ") +
      ', and no changeset has an "Upgrade:" paragraph. If self-hosters must do something when ' +
      'they upgrade, say what in a changeset paragraph starting "Upgrade:"; if not, add ' +
      '"Upgrade: none". See CONTRIBUTING.md.',
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [command, ...args] = process.argv.slice(2);
  if (command === "write") write();
  else if (command === "check" && args.length === 2) check(args[0], args[1]);
  else {
    console.error("Usage: upgrade-notes.mjs write | check <base> <head>");
    process.exit(64);
  }
}
