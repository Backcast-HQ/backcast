// The Version Packages PR's description, written from the changesets once each.
//
//   node scripts/release-pr-notes.mjs write <file>
//     Before the changesets step (which checks out the Version PR's branch and drops the
//     changesets): writes the description to <file>. The release workflow then sets it on the PR.
//
// Every @backcast package is versioned together (the "fixed" group in .changeset/config.json), so
// changesets/action lists each change under every package it touches, plus an "Updated
// dependencies" list for each of the rest. With 40-odd packages that passes GitHub's size limit
// for a PR description, and the action then leaves every package's section empty. This lists each
// change once, under the bump it asks for, with the packages it touches.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { changesetBody, securityParagraphs, upgradeParagraphs } from "./upgrade-notes.mjs";

/** GitHub refuses a PR description over 65,536 characters; this leaves room to spare. */
export const MAX_BODY = 60_000;

const BUMPS = ["major", "minor", "patch"];
const HEADINGS = { major: "Major changes", minor: "Minor changes", patch: "Patch changes" };
const NONE = /^none(?:\.|$)/i;

/** The packages a changeset names and the bump each asks for, from its front matter. */
export function changesetBumps(text) {
  const match = /^---\n((?:[\s\S]*?\n)?)---/.exec(text);
  if (!match) return {};
  const out = {};
  for (const line of match[1].split("\n")) {
    const entry = /^\s*["']?(@?[\w/.-]+)["']?\s*:\s*["']?(major|minor|patch)["']?\s*$/.exec(line);
    if (entry) out[entry[1]] = entry[2];
  }
  return out;
}

/** A changeset as the description lists it: its text, packages and the largest bump it asks. */
export function readChangeset(text) {
  const bumps = changesetBumps(text);
  const packages = Object.keys(bumps).sort();
  const bump = BUMPS.find((b) => Object.values(bumps).includes(b)) ?? null;
  // "Upgrade: none" and "Security: none" say the author checked; the list needn't repeat them.
  const body = changesetBody(text)
    .split(/\n\s*\n/)
    .filter((p) => !/^(?:Upgrade|Security):\s*none(?:\.|\s|$)/i.test(p.trim()))
    .join("\n\n")
    .trim();
  return { bump, packages, body };
}

/** The version every package in the fixed group goes to, from the current one and the bumps. */
export function nextVersion(current, bumps) {
  const [major = 0, minor = 0, patch = 0] = current.split(".").map((n) => Number.parseInt(n, 10));
  if (bumps.includes("major")) return `${major + 1}.0.0`;
  if (bumps.includes("minor")) return `${major}.${minor + 1}.0`;
  if (bumps.includes("patch")) return `${major}.${minor}.${patch + 1}`;
  return current;
}

const short = (name) => name.replace(/^@backcast\//, "");

/** One change as a list item: its text, continuation lines indented, then its packages. */
function item(change, firstParagraphOnly) {
  const text = firstParagraphOnly ? (change.body.split(/\n\s*\n/)[0] ?? "") : change.body;
  const lines = text.split("\n");
  const packages = change.packages.map((p) => `\`${short(p)}\``).join(", ");
  return [
    `- ${lines[0] ?? ""}`,
    ...lines.slice(1).map((l) => (l.trim() === "" ? "" : `  ${l}`)),
    "",
    `  <sub>${packages}</sub>`,
  ].join("\n");
}

/**
 * The description for the release that carries these changesets. When the full text of every
 * change would pass MAX_BODY, each keeps only its first paragraph; the CHANGELOGs keep it all.
 */
export function releaseNotes({ version, packageCount, changesets }) {
  const changes = changesets.map(readChangeset).filter((c) => c.bump !== null);
  const asks = (read) => changes.flatMap((c) => read(c.body)).filter((p) => !NONE.test(p.trim()));
  const build = (firstParagraphOnly) => {
    const parts = [
      `Releases **${version}** of every Backcast package (${packageCount}, versioned together). Each change is listed once, with the packages it touches; the CHANGELOG files have the same entries per package.`,
    ];
    const security = asks(securityParagraphs);
    if (security.length > 0) {
      parts.push(["### Security", "", ...security.map((p) => `- ${p}`)].join("\n"));
    }
    const upgrade = asks(upgradeParagraphs);
    if (upgrade.length > 0) {
      parts.push(["### Upgrade notes", "", ...upgrade.map((p) => `- ${p}`)].join("\n"));
    }
    for (const bump of BUMPS) {
      const these = changes.filter((c) => c.bump === bump);
      if (these.length === 0) continue;
      parts.push(
        [
          `### ${HEADINGS[bump]}`,
          "",
          these.map((c) => item(c, firstParagraphOnly)).join("\n\n"),
        ].join("\n"),
      );
    }
    if (firstParagraphOnly) {
      parts.push("_Each change shows its first paragraph here, to fit GitHub's size limit._");
    }
    return `${parts.join("\n\n")}\n`;
  };
  const full = build(false);
  if (full.length <= MAX_BODY) return full;
  const trimmed = build(true);
  if (trimmed.length <= MAX_BODY) return trimmed;
  return `${trimmed.slice(0, MAX_BODY - 80)}\n\n_Cut short to fit GitHub's size limit._\n`;
}

function packageCount() {
  let count = 0;
  for (const root of ["apps", "packages", "packages/connectors"]) {
    for (const name of readdirSync(root, { withFileTypes: true })) {
      if (!name.isDirectory()) continue;
      try {
        const pkg = JSON.parse(readFileSync(join(root, name.name, "package.json"), "utf8"));
        if (typeof pkg.name === "string" && pkg.name.startsWith("@backcast/")) count += 1;
      } catch {
        // Not a package.
      }
    }
  }
  return count;
}

function main([command, file]) {
  if (command !== "write" || !file) {
    console.error("usage: node scripts/release-pr-notes.mjs write <file>");
    process.exit(2);
  }
  const changesets = readdirSync(".changeset")
    .filter((f) => f.endsWith(".md") && f !== "README.md")
    .sort()
    .map((f) => readFileSync(join(".changeset", f), "utf8"));
  const current = JSON.parse(readFileSync("apps/web/package.json", "utf8")).version;
  const bumps = changesets.map((t) => readChangeset(t).bump).filter(Boolean);
  writeFileSync(
    file,
    releaseNotes({
      version: nextVersion(current, bumps),
      packageCount: packageCount(),
      changesets,
    }),
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main(process.argv.slice(2));
