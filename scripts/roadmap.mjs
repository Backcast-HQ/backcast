// The public roadmap, generated from GitHub issues. Open issues labeled `roadmap` are the single
// source; a maintainer sets each one's stage and area with labels. From them, recently closed
// roadmap issues and the last few releases:
//
//   node scripts/roadmap.mjs write
//     Writes the docs' Roadmap page (ROADMAP_PAGE) and the JSON feed the website reads
//     (ROADMAP_FEED), then formats both with Prettier. Reads GitHub through `gh api`, which uses
//     GH_TOKEN (or GITHUB_TOKEN) in Actions and your own `gh auth login` locally.
//
// The output has no timestamps and is sorted, so it only changes when an item, a vote count or a
// release changes. .github/workflows/roadmap.yml runs it nightly and when a roadmap issue is
// labeled, unlabeled, closed or reopened, and opens one bot PR with any change. See
// CONTRIBUTING.md.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";

export const REPO = "Backcast-HQ/backcast";
export const ROADMAP_PAGE = "apps/docs/content/docs/roadmap.mdx";
export const ROADMAP_FEED = "apps/docs/public/roadmap.json";
export const FEED_VERSION = 1;

export const STAGES = [
  { id: "now", title: "Now", blurb: "Being built." },
  { id: "next", title: "Next", blurb: "Planned once what's being built ships." },
  { id: "later", title: "Later", blurb: "Wanted, not yet scheduled." },
];

// Page order. An item with no area label lands in "other", last.
export const AREAS = [
  { id: "connectors", title: "Connectors" },
  { id: "reports", title: "Reports" },
  { id: "ai", title: "AI" },
  { id: "data", title: "Data" },
  { id: "api", title: "API" },
  { id: "ui", title: "App" },
  { id: "self-hosting", title: "Self-hosting" },
  { id: "other", title: "Other" },
];

export const PRO_BADGE = "Cloud / PRO";
const RELEASES_SHOWN = 3;
const HIGHLIGHTS_PER_RELEASE = 5;
const CLOSED_SHOWN = 10;
const SUMMARY_MAX = 280;

/** Lower-cased label names of a GitHub issue. */
function labelNames(issue) {
  return (issue.labels ?? []).map((l) => (typeof l === "string" ? l : l.name).toLowerCase());
}

function labelValue(names, prefix) {
  const found = names.filter((n) => n.startsWith(prefix)).map((n) => n.slice(prefix.length).trim());
  return found.sort()[0];
}

/**
 * Plain text for the first paragraph of an issue body: headings, HTML comments and markup left
 * out, code spans kept, cut at a word boundary. Issue text is written by anyone who can edit the
 * issue, so it is only ever rendered through `mdxText`.
 */
export function summarize(body, max = SUMMARY_MAX) {
  const text = (body ?? "").replace(/\r\n?/g, "\n").replace(/<!--[\s\S]*?(-->|$)/g, "");
  const paragraph =
    text
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .find((p) => p !== "" && !/^(#|```|~~~|\||>|<)/.test(p)) ?? "";
  let plain = paragraph
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
  return truncate(plain, max);
}

function truncate(text, max) {
  if (text.length <= max) return text;
  let cut = text.slice(0, max);
  cut = cut.slice(0, cut.lastIndexOf(" ") > 0 ? cut.lastIndexOf(" ") : max);
  // A cut inside a code span would leave a backtick that opens one to the end of the line.
  if ((cut.match(/`/g) ?? []).length % 2 === 1) cut = cut.slice(0, cut.lastIndexOf("`"));
  return `${cut.trimEnd()}…`;
}

/**
 * Text that MDX renders as written: code spans kept, and everything else escaped so it can't
 * become JSX, an expression, a link (bare addresses included), emphasis or a list. Issue titles
 * and bodies go through this.
 */
export function mdxText(text) {
  return String(text)
    .replace(/\s+/g, " ")
    .trim()
    .split(/(`[^`]+`)/)
    .map((part, i) => (i % 2 === 1 ? part : escapeProse(part, i === 0)))
    .join("");
}

// GitHub-flavored Markdown turns a bare web or email address into a link on its own, and no
// escape stops it. Such a word is shown as code instead, which is never linked.
const BARE_ADDRESS = /(\S*(?::\/\/|www\.|@)\S*)/i;

function escapeProse(text, atStart) {
  return text
    .split(BARE_ADDRESS)
    .map((part, i) => {
      if (i % 2 === 1) return `\`${part.replace(/`/g, "")}\``;
      let out = part.replace(/[\\`*_{}[\]()<>#|~!&]/g, "\\$&");
      if (atStart && i === 0) out = out.replace(/^[-+=]/, "\\$&").replace(/^(\d+)\./, "$1\\.");
      return out;
    })
    .join("");
}

/** The roadmap items from GitHub's issue list: open `roadmap` issues, pull requests left out. */
export function toItems(issues) {
  return issues
    .filter((i) => !i.pull_request && i.state === "open" && labelNames(i).includes("roadmap"))
    .map((i) => {
      const names = labelNames(i);
      const stage = labelValue(names, "stage:");
      const area = labelValue(names, "area:");
      return {
        number: i.number,
        title: String(i.title).trim(),
        url: `https://github.com/${REPO}/issues/${i.number}`,
        summary: summarize(i.body),
        stage: STAGES.some((s) => s.id === stage) ? stage : "later",
        area: AREAS.some((a) => a.id === area && a.id !== "other") ? area : null,
        edition: names.includes("edition: pro") ? "pro" : "core",
        votes: i.reactions?.["+1"] ?? 0,
      };
    })
    .sort(byVotes);
}

function byVotes(a, b) {
  return b.votes - a.votes || a.number - b.number;
}

/** Roadmap issues closed as done, newest first. */
export function toClosed(issues) {
  return issues
    .filter(
      (i) =>
        !i.pull_request &&
        i.state === "closed" &&
        i.state_reason !== "not_planned" &&
        i.state_reason !== "duplicate" &&
        labelNames(i).includes("roadmap"),
    )
    .sort((a, b) => String(b.closed_at).localeCompare(String(a.closed_at)) || b.number - a.number)
    .slice(0, CLOSED_SHOWN)
    .map((i) => ({
      number: i.number,
      title: String(i.title).trim(),
      url: `https://github.com/${REPO}/issues/${i.number}`,
    }));
}

/**
 * The headline items of a release: its major and minor changes (patch changes when it has none),
 * each cut to its first sentence. Release notes are the changesets' CHANGELOG text.
 */
export function releaseHighlights(body) {
  const sections = new Map();
  let current = null;
  for (const line of (body ?? "").replace(/\r\n?/g, "\n").split("\n")) {
    const heading = /^#{2,4}\s+(.+?)\s*$/.exec(line);
    if (heading) {
      current = heading[1].toLowerCase();
      if (!sections.has(current)) sections.set(current, []);
      continue;
    }
    const bullet = /^[-*]\s+(?:[0-9a-f]{7,40}:\s+)?(.+)$/.exec(line);
    if (current && bullet) sections.get(current).push(bullet[1]);
    // A wrapped bullet's next lines are indented; they belong to the bullet but don't change
    // its first sentence unless it had none.
    else if (current && /^\s+\S/.test(line) && sections.get(current).length > 0) {
      const list = sections.get(current);
      if (!/[.!?]/.test(list[list.length - 1])) list[list.length - 1] += ` ${line.trim()}`;
    }
  }
  const pick = (...names) => names.flatMap((n) => sections.get(n) ?? []);
  let items = pick("major changes", "minor changes");
  if (items.length === 0) items = pick("patch changes");
  return items
    .filter((t) => !/^Updated dependencies/i.test(t))
    .map(firstSentence)
    .filter(Boolean)
    .slice(0, HIGHLIGHTS_PER_RELEASE);
}

function firstSentence(text) {
  const plain = summarize(text, Infinity);
  // A full stop that ends a sentence: followed by a space and a capital, or the end.
  const end = /[.!?](?=\s+[A-Z(`]|$)/.exec(plain);
  return truncate(end ? plain.slice(0, end.index + 1) : plain, SUMMARY_MAX);
}

function versionKey(tag) {
  return String(tag)
    .replace(/^v/, "")
    .split(/[.-]/)
    .map((p) => (/^\d+$/.test(p) ? p.padStart(8, "0") : p));
}

/** The latest published releases, by version, with their headline items. */
export function toReleases(releases) {
  return releases
    .filter((r) => !r.draft && !r.prerelease && r.tag_name)
    .sort((a, b) => {
      const ka = versionKey(a.tag_name);
      const kb = versionKey(b.tag_name);
      for (let i = 0; i < Math.max(ka.length, kb.length); i++) {
        const c = (kb[i] ?? "").localeCompare(ka[i] ?? "");
        if (c !== 0) return c;
      }
      return 0;
    })
    .slice(0, RELEASES_SHOWN)
    .map((r) => ({
      tag: r.tag_name,
      name: r.name || r.tag_name,
      url: `https://github.com/${REPO}/releases/tag/${encodeURIComponent(r.tag_name)}`,
      highlights: releaseHighlights(r.body),
    }));
}

/** Everything the page and the feed show, from GitHub's raw lists. */
export function buildRoadmap({ issues, closedIssues, releases }) {
  return {
    items: toItems(issues),
    shipped: { releases: toReleases(releases), issues: toClosed(closedIssues) },
  };
}

/**
 * The website's feed. Its shape is documented on the docs page "The roadmap feed"
 * (apps/docs/content/docs/develop/roadmap-feed.mdx); `version` goes up only on a breaking change.
 */
export function renderFeed(roadmap) {
  const feed = {
    version: FEED_VERSION,
    repository: REPO,
    page: "https://docs.backcasthq.com/roadmap",
    stages: STAGES.map(({ id, title }) => ({ id, title })),
    areas: AREAS.map(({ id, title }) => ({ id, title })),
    items: STAGES.flatMap((s) => roadmap.items.filter((i) => i.stage === s.id)),
    shipped: roadmap.shipped,
  };
  return `${JSON.stringify(feed, null, 2)}\n`;
}

function renderItem(item) {
  const meta = [`👍 ${item.votes}`];
  if (item.edition === "pro") meta.push(`**${PRO_BADGE}**`);
  const head = `- [${mdxText(item.title)}](${item.url}) · ${meta.join(" · ")}`;
  // A backslash at the end of a line is a line break, so the summary sits under the title.
  return item.summary ? `${head}\\\n  ${mdxText(item.summary)}` : head;
}

/** The docs' Roadmap page. */
export function renderPage(roadmap) {
  const out = [
    "---",
    "title: Roadmap",
    "description: What Backcast is building now, what comes next, and what we'd like to build later.",
    "---",
    "",
    "{/* Generated by scripts/roadmap.mjs from GitHub issues labeled `roadmap`. Don't edit by hand: change the issues. */}",
    "",
    "This page lists what we're building now, what comes next and what we'd like to build later.",
    `Every item is a [GitHub issue labeled \`roadmap\`](https://github.com/${REPO}/issues?q=is%3Aissue+is%3Aopen+label%3Aroadmap),`,
    "and this page is rebuilt from those issues every night, so it can't fall behind them.",
    "",
    "- **Vote** with a 👍 on an issue. Votes show here, and they're one of the things a maintainer",
    "  weighs when choosing what moves up, along with what Shopify brands and their agencies ask",
    "  for most and what each platform's API allows.",
    "- **Order**: a maintainer sets each item's stage. Within a stage and area, items are listed by",
    "  votes. Nothing here is a promise, and there are no dates: plans change as we learn.",
    `- **${PRO_BADGE}** marks items for the hosted Cloud and the PRO license. Everything else is`,
    "  in the open source core.",
    "- **Missing something?** [Open an issue](https://github.com/" + REPO + "/issues/new) saying",
    "  what you need and why. A maintainer adds it here if it fits.",
  ];

  for (const stage of STAGES) {
    out.push("", `## ${stage.title}`, "", stage.blurb);
    const inStage = roadmap.items.filter((i) => i.stage === stage.id);
    if (inStage.length === 0) out.push("", "Nothing here yet.");
    for (const area of AREAS) {
      const inArea = inStage.filter((i) => (i.area ?? "other") === area.id);
      if (inArea.length === 0) continue;
      out.push("", `### ${area.title}`, "", ...inArea.map(renderItem));
    }
  }

  out.push("", "## Recently shipped");
  const { releases, issues } = roadmap.shipped;
  if (releases.length === 0 && issues.length === 0) out.push("", "Nothing yet.");
  for (const release of releases) {
    // The docs make each heading a link to itself, so the release's own link goes under it.
    const name = mdxText(release.name);
    out.push("", `### ${name}`, "", `[${name} release notes](${release.url})`, "");
    if (release.highlights.length === 0) out.push("Fixes and small changes.");
    else out.push(...release.highlights.map((h) => `- ${mdxText(h)}`));
  }
  if (issues.length > 0) {
    out.push("", "### Roadmap items done", "");
    out.push(...issues.map((i) => `- [${mdxText(i.title)}](${i.url})`));
  }
  out.push(
    "",
    `Every change is in the [release notes](https://github.com/${REPO}/releases). The website reads`,
    "this page's items from [roadmap.json](/roadmap.json), described in",
    "[The roadmap feed](/develop/roadmap-feed).",
    "",
  );
  return out.join("\n");
}

function ghJson(path) {
  const out = execFileSync("gh", ["api", "--paginate", "--slurp", path], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(out).flat();
}

function fetchRoadmap() {
  const issues = ghJson(`repos/${REPO}/issues?labels=roadmap&state=open&per_page=100`);
  // The newest closed ones are enough: only CLOSED_SHOWN are shown.
  const closed = JSON.parse(
    execFileSync(
      "gh",
      ["api", `repos/${REPO}/issues?labels=roadmap&state=closed&sort=updated&per_page=50`],
      { encoding: "utf8" },
    ),
  );
  const releases = JSON.parse(
    execFileSync("gh", ["api", `repos/${REPO}/releases?per_page=20`], { encoding: "utf8" }),
  );
  return buildRoadmap({ issues, closedIssues: closed, releases });
}

function write() {
  const roadmap = fetchRoadmap();
  for (const [file, text] of [
    [ROADMAP_PAGE, renderPage(roadmap)],
    [ROADMAP_FEED, renderFeed(roadmap)],
  ]) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  execFileSync("pnpm", ["exec", "prettier", "--write", ROADMAP_PAGE, ROADMAP_FEED], {
    stdio: "inherit",
  });
  console.log(
    `Roadmap: ${roadmap.items.length} items, ${roadmap.shipped.releases.length} releases, ` +
      `${roadmap.shipped.issues.length} done.`,
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [command] = process.argv.slice(2);
  if (command === "write") write();
  else {
    console.error("Usage: roadmap.mjs write");
    process.exit(64);
  }
}
