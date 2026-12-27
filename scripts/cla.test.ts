import { describe as group, expect, it } from "vitest";
import {
  askText,
  authorsOf,
  BOT,
  check,
  describe,
  PHRASE,
  recordOf,
  signedIds,
  verdict,
} from "./cla.mjs";

const repo = "Backcast-HQ/backcast";
const bot = { login: BOT, type: "Bot", id: 1 };
const dana = { login: "dana-example", id: 501, type: "User" };
const lee = { login: "lee-example", id: 502, type: "User" };
const commit = (author: unknown, sha = "a".repeat(40)) => ({ sha, author });
const signature = {
  id: dana.id,
  login: dana.login,
  pull: 7,
  url: "https://github.com/Backcast-HQ/backcast/pull/7#issuecomment-1",
  at: "2026-12-27T00:00:00Z",
};

/** GitHub, as far as the check uses it: one pull request, and whatever issues it makes. */
function fakeGitHub(commits: unknown[], opts: { count?: number } = {}) {
  type Comment = { id: number; user: unknown; body: string };
  const comments = new Map<number, Comment[]>([[7, []]]);
  const issues: { number: number; user: unknown; locked: boolean }[] = [];
  const statuses: { state: string; description: string; context: string }[] = [];
  let next = 100;
  const api = async (path: string, method = "GET", body?: Record<string, string>) => {
    await Promise.resolve();
    const p = path.replace(`/repos/${repo}`, "").replace(/\?.*$/, "");
    if (p === "/pulls/7") return { head: { sha: "head" }, commits: opts.count ?? commits.length };
    if (p === "/pulls/7/commits") return commits;
    if (p === "/statuses/head") return statuses.push(body as never);
    if (p === "/issues" && method === "GET") return issues;
    if (p === "/issues") {
      const issue = { number: next++, user: bot, locked: false };
      issues.push(issue);
      comments.set(issue.number, []);
      return issue;
    }
    const lock = /^\/issues\/(\d+)\/lock$/.exec(p);
    if (lock) {
      for (const i of issues) if (i.number === Number(lock[1])) i.locked = true;
      return null;
    }
    const edit = /^\/issues\/comments\/(\d+)$/.exec(p);
    if (edit) {
      const c = [...comments.values()].flat().find((x) => x.id === Number(edit[1]));
      if (c) c.body = body?.body ?? "";
      return c;
    }
    const list = comments.get(Number(/^\/issues\/(\d+)\/comments$/.exec(p)?.[1]));
    if (!list) throw new Error(`unexpected ${method} ${path}`);
    if (method === "GET") return list;
    return list.push({ id: next++, user: bot, body: body?.body ?? "" });
  };
  return { api, comments, issues, statuses };
}

const says = (user: unknown, body: string) => ({
  user,
  body,
  html_url: signature.url,
  created_at: signature.at,
});

group("who has to sign", () => {
  it("lists each account once, and the commits linked to none", () => {
    const found = authorsOf([commit(dana), commit(dana), commit(null, "b1"), commit({}, "b2")]);
    expect(found).toEqual({
      authors: [{ id: 501, login: "dana-example" }],
      unlinked: ["b1", "b2"],
    });
  });

  it("covers bots and members, in any case, and nobody else", () => {
    const authors = [{ id: 9, login: "EJU1" }, { id: 8, login: "dependabot[bot]" }, dana];
    expect(verdict({ authors, unlinked: [] }, new Set())).toMatchObject({
      ok: false,
      missing: [dana],
    });
    expect(verdict({ authors, unlinked: [] }, new Set([dana.id])).ok).toBe(true);
    expect(verdict({ authors: [], unlinked: ["b1"] }, new Set()).ok).toBe(false);
  });
});

group("signatures", () => {
  it("counts only what the bot recorded, for this version", () => {
    const body = recordOf(signature);
    expect(signedIds([{ user: bot, body }])).toEqual(new Set([dana.id]));
    // Anyone can type the same text: the author is what counts.
    expect(signedIds([{ user: lee, body }])).toEqual(new Set());
    expect(signedIds([{ user: { ...lee, login: BOT }, body }])).toEqual(new Set());
    expect(signedIds([{ user: bot, body }], "2.0")).toEqual(new Set());
  });
});

group("the check", () => {
  it("passes a member's pull request without a comment", async () => {
    const gh = fakeGitHub([commit({ login: "eju1", id: 9 })]);
    await check({ api: gh.api, repo, pull: 7, comment: undefined });
    expect(gh.statuses).toMatchObject([{ context: "CLA signed", state: "success" }]);
    expect(gh.comments.get(7)).toEqual([]);
  });

  it("asks once, records the signature on a locked issue, then passes", async () => {
    const gh = fakeGitHub([commit(dana)]);
    const run = (comment?: unknown) => check({ api: gh.api, repo, pull: 7, comment });
    await run();
    await run();
    expect(gh.statuses.map((s) => s.state)).toEqual(["failure", "failure"]);
    expect(gh.comments.get(7)).toHaveLength(1);
    expect(gh.comments.get(7)?.[0]?.body).toContain(PHRASE);

    await run(says(dana, `\n${PHRASE} `));
    expect(gh.statuses.at(-1)?.state).toBe("success");
    expect(gh.issues).toMatchObject([{ locked: true }]);
    expect(gh.comments.get(gh.issues[0]?.number ?? 0)?.[0]?.body).toContain(signature.url);
    expect(gh.comments.get(7)?.[0]?.body).toContain("Thank you");

    // Signing again, or a later push, records nothing new.
    await run(says(dana, PHRASE));
    await run();
    expect(gh.comments.get(gh.issues[0]?.number ?? 0)).toHaveLength(1);
    expect(gh.statuses.at(-1)?.state).toBe("success");
  });

  it("takes a signature only from someone who wrote a commit here, and only the exact phrase", async () => {
    const gh = fakeGitHub([commit(dana)]);
    const run = (comment: unknown) => check({ api: gh.api, repo, pull: 7, comment });
    await run(says(lee, PHRASE));
    await run(says(dana, `I won't say "${PHRASE}"`));
    await run(says(dana, "recheck"));
    expect(gh.issues).toEqual([]);
    expect(gh.statuses.every((s) => s.state === "failure")).toBe(true);
  });

  it("waits for everyone, and fails when GitHub can't list every commit", async () => {
    const gh = fakeGitHub([commit(dana), commit(lee)]);
    await check({ api: gh.api, repo, pull: 7, comment: says(dana, PHRASE) });
    expect(gh.statuses.at(-1)).toMatchObject({ state: "failure" });
    expect(gh.comments.get(7)?.[0]?.body).toContain("@lee-example");
    expect(gh.comments.get(7)?.[0]?.body).not.toContain("@dana-example");

    const many = fakeGitHub([commit({ login: "eju1", id: 9 })], { count: 251 });
    await check({ api: many.api, repo, pull: 7, comment: undefined });
    expect(many.statuses).toMatchObject([{ state: "failure" }]);
  });

  it("keeps the status within GitHub's 140 characters", () => {
    const none = { ok: false, missing: [], unlinked: [] };
    for (const v of [
      { ...none, ok: true },
      { ...none, missing: [dana, lee] },
      { ...none, unlinked: ["b1"] },
    ]) {
      expect(describe(v).length).toBeLessThanOrEqual(140);
      expect(askText(v, repo)).not.toContain("undefined");
    }
  });
});
