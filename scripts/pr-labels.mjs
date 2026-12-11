// Labels a pull request by what its files say, where paths alone can't tell
// (.github/labeler.yml labels by path):
//
//   security  a changeset in the PR has a "Security:" paragraph (other than "Security: none"),
//             the marker scripts/upgrade-notes.mjs turns into a security release.
//   contract  a migration in the PR changes the raw, wh or agg schema, whatever it's named.
//
//   node scripts/pr-labels.mjs
//     In .github/workflows/labels.yml, after each push to a PR (workflow_run). Reads the PR's changed files and
//     their diffs from the GitHub API, never from a checkout, so the PR's code is never run: what
//     the files say is only matched against fixed patterns. Needs GITHUB_TOKEN,
//     GITHUB_REPOSITORY and PR_NUMBER. Adds labels, never removes them.
import { pathToFileURL } from "node:url";
import { actions, changesetBody, securityParagraphs } from "./upgrade-notes.mjs";

const CHANGESET = /^\.changeset\/[^/]+\.md$/;
const MIGRATION_SQL = /^packages\/db\/migrations\/[^/]+\/[^/]+\.sql$/;
// A reference to one of the warehouse schemas: `wh.ad_campaign_daily`, `schema wh`, `"agg".x`, or
// the name as a string, as in `n.nspname in ('raw', 'wh', 'agg')` or a `format('%I.%I', ...)`.
const WAREHOUSE_SCHEMA =
  /(?:^|[^\w."])"?(?:raw|wh|agg)"?\.["\w]|\bschema\s+(?:if\s+not\s+exists\s+)?"?(?:raw|wh|agg)\b|'(?:raw|wh|agg)'/i;

/**
 * The text of a file after the change, as far as its diff shows it: the added and unchanged lines
 * of each hunk. For a new file that's the whole file.
 */
export function afterText(patch) {
  return patch
    .split("\n")
    .filter((line) => !line.startsWith("@@") && !line.startsWith("-") && !line.startsWith("\\"))
    .map((line) => line.slice(1))
    .join("\n");
}

/** The lines a diff adds or removes, without their +/- marks or SQL `--` comments. */
function changedLines(patch) {
  return patch
    .split("\n")
    .filter((line) => /^[+-]/.test(line))
    .map((line) => line.slice(1).replace(/--.*$/, ""));
}

/**
 * The labels a PR's files call for. `files` are the entries of GitHub's "list pull request files"
 * API: `filename`, `status`, `changes`, and `patch`, which GitHub leaves out for a large or binary file.
 */
export function contentLabels(files) {
  const labels = new Set();
  for (const file of files) {
    if (file.status === "removed") continue;
    if (CHANGESET.test(file.filename) && file.filename !== ".changeset/README.md") {
      const body = changesetBody(afterText(file.patch ?? ""));
      if (actions(securityParagraphs(body)).length > 0) labels.add("security");
    }
    if (MIGRATION_SQL.test(file.filename)) {
      // A migration too large for GitHub to show its diff gets a closer look anyway. A rename
      // that changes nothing has no diff either, and nothing to look at.
      const touches =
        file.patch === undefined
          ? file.changes !== 0
          : changedLines(file.patch).some((l) => WAREHOUSE_SCHEMA.test(l));
      if (touches) labels.add("contract");
    }
  }
  return [...labels].sort();
}

async function github(path, init = {}) {
  const response = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      "x-github-api-version": "2022-11-28",
      ...init.headers,
    },
  });
  if (!response.ok) throw new Error(`GitHub ${init.method ?? "GET"} ${path}: ${response.status}`);
  return response.json();
}

async function main() {
  const repo = process.env.GITHUB_REPOSITORY;
  const pr = process.env.PR_NUMBER;
  if (!repo || !pr || !process.env.GITHUB_TOKEN) {
    console.error("Needs GITHUB_TOKEN, GITHUB_REPOSITORY and PR_NUMBER.");
    process.exit(64);
  }
  const files = [];
  // GitHub lists up to 3,000 files, 100 a page.
  for (let page = 1; page <= 30; page++) {
    const batch = await github(`/repos/${repo}/pulls/${pr}/files?per_page=100&page=${page}`);
    files.push(...batch);
    if (batch.length < 100) break;
  }
  const labels = contentLabels(files);
  if (labels.length === 0) {
    console.log("No label from file contents.");
    return;
  }
  await github(`/repos/${repo}/issues/${pr}/labels`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ labels }),
  });
  console.log(`Labeled: ${labels.join(", ")}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
