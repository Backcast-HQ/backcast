// The Contributor License Agreement check (CLA/README.md). Sets the `CLA signed` status on a pull
// request, and records a signature when someone posts the signing phrase.
//
//   node scripts/cla.mjs
//     In .github/workflows/cla.yml, which runs it as main has it, never as the pull request does.
//     Needs GITHUB_TOKEN and GITHUB_REPOSITORY, with PR_NUMBER after a push, or GITHUB_EVENT_PATH
//     for a comment. Commits and comments are read from the GitHub API as data.
//
// Signatures are comments this workflow's bot posts on a locked issue labeled `cla`. Only comments
// by that bot count, so nobody can record a signature for someone else.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const PHRASE = "I have read the Backcast CLA and I hereby sign it";
/** The agreement's version. A material change to its text raises it, and everyone signs again. */
export const VERSION = "1.0";
export const BOT = "github-actions[bot]";
const LABEL = "cla";
const STATUS = "CLA signed";
/** GitHub lists at most this many of a pull request's commits. */
const MAX_COMMITS = 250;
const ASK = "<!-- backcast-cla -->";
const RECORD = /<!-- backcast-cla-signature (\{.*\}) -->/;

/**
 * Who doesn't sign: bots, and people covered another way. Add each new Backcast-HQ member, and
 * each username on an accepted entity CLA. GitHub usernames, any case.
 */
export const COVERED = [
  "eju1",
  "backcast-hq-release[bot]",
  "dependabot[bot]",
  "renovate[bot]",
  "github-actions[bot]",
];

const isBot = (user) => user?.login === BOT && user.type === "Bot";

/** The accounts that wrote a pull request's commits, and the commits linked to no account. */
export function authorsOf(commits) {
  const authors = new Map();
  const unlinked = [];
  for (const commit of commits) {
    // GitHub sends null, or an empty object, for an email that isn't on any account.
    if (commit.author?.id) authors.set(commit.author.id, commit.author.login);
    else unlinked.push(commit.sha);
  }
  return { authors: [...authors].map(([id, login]) => ({ id, login })), unlinked };
}

/** The account ids that signed this version, from the signatures issue's comments. */
export function signedIds(comments, version = VERSION) {
  const ids = new Set();
  for (const comment of comments) {
    if (!isBot(comment.user)) continue;
    const json = RECORD.exec(comment.body ?? "")?.[1];
    if (!json) continue;
    const record = JSON.parse(json);
    if (record.version === version) ids.add(record.id);
  }
  return ids;
}

/** The comment that records one signature: the agreement's "How to sign" says what it holds. */
export function recordOf({ id, login, pull, url, at }) {
  const record = JSON.stringify({ version: VERSION, id, login, pull, url, at });
  return [
    `\`${login}\` (GitHub user ID ${id}) signed version ${VERSION} of the Backcast Individual CLA on #${pull}, at ${at}: ${url}`,
    `<!-- backcast-cla-signature ${record} -->`,
  ].join("\n\n");
}

/** Whether everyone is covered, and what to say when not. */
export function verdict({ authors, unlinked }, signed) {
  const covered = new Set(COVERED.map((login) => login.toLowerCase()));
  const missing = authors.filter((a) => !covered.has(a.login.toLowerCase()) && !signed.has(a.id));
  return { ok: missing.length === 0 && unlinked.length === 0, missing, unlinked };
}

/** The status line on the pull request; GitHub allows 140 characters. */
export function describe({ ok, missing, unlinked }) {
  if (ok) return "Every commit author has signed, or doesn't need to.";
  if (missing.length > 0) {
    return `Waiting for ${missing.length === 1 ? "1 person" : `${missing.length} people`} to sign. See the comment on this pull request.`;
  }
  return `${unlinked.length === 1 ? "1 commit isn't" : `${unlinked.length} commits aren't`} linked to a GitHub account. See the comment.`;
}

/** What the bot asks for on the pull request. */
export function askText({ ok, missing, unlinked }, repo) {
  if (ok) return `${ASK}\nEveryone who wrote a commit here has signed the Backcast CLA. Thank you.`;
  const blob = `https://github.com/${repo}/blob/main/CLA`;
  const parts = [ASK, "Thanks for your contribution."];
  if (missing.length > 0) {
    parts.push(
      `Before we can merge it, ${missing.map((a) => `@${a.login}`).join(", ")} needs to sign the [Backcast Individual Contributor License Agreement](${blob}/individual-cla.md), once for all their contributions. You keep the copyright in your work. The agreement lets the project license it, including in Backcast Cloud, which pays for the open source core.`,
      `To sign, post a comment with exactly this text:`,
      `\`\`\`\n${PHRASE}\n\`\`\``,
      `Your username, the time and a link to your comment are recorded in a public issue in this repository. If you contribute for an employer, ask a maintainer about the [entity agreement](${blob}/entity-cla.md).`,
    );
  }
  if (unlinked.length > 0) {
    parts.push(
      `These commits use an email address that isn't on a GitHub account, so we can't tell who wrote them: ${unlinked.map((sha) => sha.slice(0, 7)).join(", ")}. Add the address to your account, then comment \`recheck\`.`,
    );
  }
  return parts.join("\n\n");
}

/** Every page of a list the GitHub API returns. */
async function all(api, path) {
  const items = [];
  for (let page = 1; ; page++) {
    const batch = await api(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`);
    items.push(...batch);
    if (batch.length < 100) return items;
  }
}

/** The issues that hold signatures: one, unless two first signatures arrived together. */
async function signatureIssues(api, repo) {
  const issues = await all(api, `/repos/${repo}/issues?labels=${LABEL}&state=all`);
  return issues.filter((i) => !i.pull_request && isBot(i.user));
}

async function readSigned(api, repo) {
  const signed = new Set();
  for (const issue of await signatureIssues(api, repo)) {
    const comments = await all(api, `/repos/${repo}/issues/${issue.number}/comments`);
    for (const id of signedIds(comments)) signed.add(id);
  }
  return signed;
}

async function record(api, repo, signature) {
  let [issue] = await signatureIssues(api, repo);
  if (!issue) {
    issue = await api(`/repos/${repo}/issues`, "POST", {
      title: "CLA signatures",
      labels: [LABEL],
      body: `Everyone who has signed the [Contributor License Agreement](https://github.com/${repo}/blob/main/CLA/README.md). The \`CLA signed\` check keeps this list: please don't edit or delete its comments.`,
    });
    await api(`/repos/${repo}/issues/${issue.number}/lock`, "PUT", {});
  }
  await api(`/repos/${repo}/issues/${issue.number}/comments`, "POST", {
    body: recordOf(signature),
  });
}

/**
 * Checks one pull request. `comment` is a comment just posted on it, if that's why this runs: one
 * that is exactly the phrase, by someone who wrote a commit here, is a signature.
 */
export async function check({ api, repo, pull: number, comment }) {
  const pull = await api(`/repos/${repo}/pulls/${number}`);
  const status = (state, description) =>
    api(`/repos/${repo}/statuses/${pull.head.sha}`, "POST", {
      context: STATUS,
      state,
      description,
      target_url: `https://github.com/${repo}/blob/main/CLA/README.md`,
    });
  if (pull.commits > MAX_COMMITS) {
    await status(
      "failure",
      `More than ${MAX_COMMITS} commits: a maintainer has to check who wrote them.`,
    );
    return "too many commits";
  }
  const found = authorsOf(await all(api, `/repos/${repo}/pulls/${number}/commits`));
  const signed = await readSigned(api, repo);
  const signer = comment?.body.trim() === PHRASE ? comment.user : undefined;
  if (signer && !signed.has(signer.id) && found.authors.some((a) => a.id === signer.id)) {
    await record(api, repo, {
      id: signer.id,
      login: signer.login,
      pull: number,
      url: comment.html_url,
      at: comment.created_at,
    });
    signed.add(signer.id);
  }
  const result = verdict(found, signed);
  // One comment, kept up to date. A pull request that never needed one doesn't get one.
  const comments = await all(api, `/repos/${repo}/issues/${number}/comments`);
  const asked = comments.find((c) => isBot(c.user) && c.body?.startsWith(ASK));
  const body = askText(result, repo);
  if (asked && asked.body !== body) {
    await api(`/repos/${repo}/issues/comments/${asked.id}`, "PATCH", { body });
  } else if (!asked && !result.ok) {
    await api(`/repos/${repo}/issues/${number}/comments`, "POST", { body });
  }
  await status(result.ok ? "success" : "failure", describe(result));
  return describe(result);
}

async function github(path, method = "GET", body = undefined) {
  const response = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      "x-github-api-version": "2022-11-28",
      ...(body ? { "content-type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) throw new Error(`GitHub ${method} ${path}: ${response.status}`);
  return response.status === 204 ? null : response.json();
}

async function main() {
  const repo = process.env.GITHUB_REPOSITORY;
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH ?? "", "utf8"));
  const comment = event.issue?.pull_request ? event.comment : undefined;
  const pull = Number(process.env.PR_NUMBER || event.issue?.number);
  if (!repo || !process.env.GITHUB_TOKEN || !Number.isInteger(pull)) {
    console.error("Needs GITHUB_TOKEN, GITHUB_REPOSITORY and a pull request.");
    process.exit(64);
  }
  console.log(`#${pull}: ${await check({ api: github, repo, pull, comment })}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
