import { describe, expect, it } from "vitest";
import { ciRunFor, ciState, describeCi, gateReleases, waitForCi } from "./ci-gate.mjs";

const SHA = "a".repeat(40);
const OTHER = "b".repeat(40);

type Run = {
  id: number;
  path: string;
  event: string;
  head_branch: string;
  head_sha: string;
  status: string;
  conclusion: string | null;
  run_attempt: number;
  html_url: string;
};

function ciRun(overrides: Partial<Run> = {}): Run {
  const id = overrides.id ?? 100;
  return {
    id,
    path: ".github/workflows/ci.yml",
    event: "push",
    head_branch: "main",
    head_sha: SHA,
    status: "completed",
    conclusion: "success",
    run_attempt: 1,
    html_url: `https://github.com/o/r/actions/runs/${id}`,
    ...overrides,
  };
}

/** A fake clock and a listRuns that answers from a script of responses, one per call. */
function harness(responses: Array<Run[] | Error>, { deadlineMs = 50 * 60_000 } = {}) {
  let clock = 0;
  let calls = 0;
  return {
    get calls() {
      return calls;
    },
    get clock() {
      return clock;
    },
    options: {
      sha: SHA,
      now: () => clock,
      sleep: async (ms: number) => {
        clock += ms;
      },
      deadline: deadlineMs,
      listRuns: async (sha: string) => {
        expect(sha).toBe(SHA);
        const next = responses[Math.min(calls, responses.length - 1)];
        calls += 1;
        if (next instanceof Error) throw next;
        return next;
      },
    },
  };
}

describe("ciRunFor", () => {
  it("takes only the CI workflow file's push run on main for that commit", () => {
    const runs = [
      ciRun({ id: 1, path: ".github/workflows/release.yml" }),
      ciRun({ id: 2, event: "pull_request" }),
      ciRun({ id: 3, head_branch: "feature" }),
      ciRun({ id: 4, head_sha: OTHER }),
      ciRun({ id: 5 }),
    ];
    expect(ciRunFor(runs, SHA)?.id).toBe(5);
  });

  it("takes the newest run when there are several", () => {
    const runs = [ciRun({ id: 7, conclusion: "failure" }), ciRun({ id: 9 }), ciRun({ id: 8 })];
    expect(ciRunFor(runs, SHA)?.id).toBe(9);
  });

  it("is null with no matching run", () => {
    expect(ciRunFor([ciRun({ head_sha: OTHER })], SHA)).toBeNull();
  });
});

describe("ciState", () => {
  it.each([
    [ciRun(), "passed"],
    [ciRun({ conclusion: "failure" }), "failed"],
    [ciRun({ conclusion: "cancelled" }), "failed"], // us-english-ignore: GitHub's conclusion
    [ciRun({ conclusion: "timed_out" }), "failed"],
    [ciRun({ conclusion: "skipped" }), "failed"],
    [ciRun({ status: "queued", conclusion: null }), "pending"],
    [ciRun({ status: "in_progress", conclusion: null }), "pending"],
    [ciRun({ status: "waiting", conclusion: null }), "pending"],
    [null, "missing"],
  ])("%# is %s", (run, state) => {
    expect(ciState(run)).toBe(state);
  });
});

describe("waitForCi", () => {
  it("passes at once when CI passed", async () => {
    const h = harness([[ciRun()]]);
    const result = await waitForCi(h.options);
    expect(result).toMatchObject({ state: "passed", timedOut: false });
    expect(h.calls).toBe(1);
  });

  it("holds at once when CI failed", async () => {
    const h = harness([[ciRun({ conclusion: "failure" })]]);
    expect(await waitForCi(h.options)).toMatchObject({ state: "failed" });
    expect(h.calls).toBe(1);
  });

  it("holds at once when CI was canceled", async () => {
    const h = harness([[ciRun({ conclusion: "cancelled" })]]); // us-english-ignore: GitHub's conclusion
    expect(await waitForCi(h.options)).toMatchObject({ state: "failed" });
  });

  it("waits while CI runs, then passes", async () => {
    const running = ciRun({ status: "in_progress", conclusion: null });
    const h = harness([[running], [running], [ciRun()]]);
    expect(await waitForCi({ ...h.options, intervalMs: 1000 })).toMatchObject({
      state: "passed",
    });
    expect(h.calls).toBe(3);
    expect(h.clock).toBe(2000);
  });

  it("waits while CI runs, then holds when it fails", async () => {
    const h = harness([
      [ciRun({ status: "queued", conclusion: null })],
      [ciRun({ conclusion: "failure" })],
    ]);
    expect(await waitForCi(h.options)).toMatchObject({ state: "failed" });
  });

  it("passes on a re-run that went green after a failed attempt", async () => {
    const h = harness([
      [ciRun({ status: "queued", conclusion: null, run_attempt: 2 })],
      [ciRun({ run_attempt: 2 })],
    ]);
    const result = await waitForCi(h.options);
    expect(result).toMatchObject({ state: "passed" });
    expect(result.run?.run_attempt).toBe(2);
  });

  it("gives up at the deadline while CI is still running", async () => {
    const h = harness([[ciRun({ status: "in_progress", conclusion: null })]], {
      deadlineMs: 50 * 60_000,
    });
    const result = await waitForCi({ ...h.options, intervalMs: 30_000 });
    expect(result).toMatchObject({ state: "pending", timedOut: true });
    expect(h.clock).toBe(50 * 60_000);
  });

  it("doesn't wait past a deadline an earlier version used up", async () => {
    const h = harness([[ciRun({ status: "in_progress", conclusion: null })]], { deadlineMs: 0 });
    expect(await waitForCi(h.options)).toMatchObject({ state: "pending", timedOut: true });
    expect(h.calls).toBe(1);
  });

  it("waits a short grace for a missing run, then holds", async () => {
    const h = harness([[]]);
    const result = await waitForCi({ ...h.options, intervalMs: 30_000, missingGraceMs: 90_000 });
    expect(result).toMatchObject({ state: "missing", run: null, timedOut: false });
    expect(h.clock).toBe(90_000);
  });

  it("finds a run that appears during the grace", async () => {
    const h = harness([[], [ciRun({ status: "queued", conclusion: null })], [ciRun()]]);
    expect(await waitForCi(h.options)).toMatchObject({ state: "passed" });
  });

  it("looks once in a dry run, whatever it finds", async () => {
    for (const runs of [[], [ciRun({ status: "in_progress", conclusion: null })]]) {
      const h = harness([runs]);
      await waitForCi({ ...h.options, wait: false });
      expect(h.calls).toBe(1);
      expect(h.clock).toBe(0);
    }
  });

  it("rides out a failed API call, but not several in a row", async () => {
    const ok = harness([new Error("502"), [ciRun()]]);
    expect(await waitForCi(ok.options)).toMatchObject({ state: "passed" });

    const broken = harness([new Error("403")]);
    await expect(waitForCi({ ...broken.options, maxErrors: 3 })).rejects.toThrow("403");
    expect(broken.calls).toBe(3);
  });
});

describe("describeCi", () => {
  it("names the commit and the run", () => {
    const run = ciRun({ conclusion: "failure" });
    const line = describeCi("v1.2.0", SHA, { state: "failed", run, timedOut: false });
    expect(line).toContain(SHA);
    expect(line).toContain(run.html_url);
    expect(line).toContain("not releasing v1.2.0");
  });

  it("says what a dry run would do", () => {
    const run = ciRun({ status: "in_progress", conclusion: null });
    expect(
      describeCi("v1.2.0", SHA, { state: "pending", run, timedOut: false }, { dryRun: true }),
    ).toContain("would wait");
    expect(
      describeCi("v1.2.0", SHA, { state: "missing", run: null, timedOut: false }, { dryRun: true }),
    ).toContain("would not release");
  });
});

describe("gateReleases", () => {
  const sha = (n: number) => String(n).repeat(40);
  const plan = [1, 2, 3].map((n) => ({
    tag: `v0.${n}.0`,
    version: `0.${n}.0`,
    commit: sha(n),
    latest: n === 3,
  }));

  /**
   * Each commit's CI over time: a list of runs (or null for none, or an Error for a failed API
   * call), the last one repeating. Returns what was released, in order, and the clock.
   */
  function world(ci: Record<string, Array<Partial<Run> | null | Error>>) {
    let clock = 0;
    const seen: Record<string, number> = {};
    const released: string[] = [];
    return {
      released,
      get clock() {
        return clock;
      },
      options: {
        plan,
        now: () => clock,
        sleep: async (ms: number) => {
          clock += ms;
        },
        deadline: 50 * 60_000,
        release: async ({ tag }: { tag: string }) => {
          released.push(tag);
        },
        listRuns: async (commit: string) => {
          const script = ci[commit] ?? [null];
          const i = Math.min(seen[commit] ?? 0, script.length - 1);
          seen[commit] = (seen[commit] ?? 0) + 1;
          const next = script[i];
          if (next instanceof Error) throw next;
          return next ? [ciRun({ head_sha: commit, ...next })] : [];
        },
      },
    };
  }
  const running = { status: "in_progress", conclusion: null };

  it("releases every version whose CI passed", async () => {
    const w = world({ [sha(1)]: [{}], [sha(2)]: [{}], [sha(3)]: [{}] });
    expect(await gateReleases(w.options)).toEqual([]);
    expect(w.released).toEqual(["v0.1.0", "v0.2.0", "v0.3.0"]);
    expect(w.clock).toBe(0);
  });

  it("holds a failed or canceled version and still releases the others", async () => {
    const w = world({
      [sha(1)]: [{ conclusion: "failure" }],
      [sha(2)]: [{ conclusion: "cancelled" }], // us-english-ignore: GitHub's conclusion
      [sha(3)]: [{}],
    });
    expect(await gateReleases(w.options)).toEqual(["v0.1.0", "v0.2.0"]);
    expect(w.released).toEqual(["v0.3.0"]);
  });

  it("releases what passed before waiting on an older version's running CI", async () => {
    const w = world({
      [sha(1)]: [running, running, {}],
      [sha(2)]: [{}],
      [sha(3)]: [{}],
    });
    const released: Array<[string, number]> = [];
    const options = {
      ...w.options,
      release: async ({ tag }: { tag: string }) => {
        released.push([tag, w.clock]);
      },
    };
    expect(await gateReleases(options)).toEqual([]);
    expect(released).toEqual([
      ["v0.2.0", 0],
      ["v0.3.0", 0],
      ["v0.1.0", 30_000],
    ]);
  });

  it("holds a version whose CI is still running at the deadline", async () => {
    const w = world({ [sha(1)]: [{}], [sha(2)]: [{}], [sha(3)]: [running] });
    expect(await gateReleases(w.options)).toEqual(["v0.3.0"]);
    expect(w.released).toEqual(["v0.1.0", "v0.2.0"]);
    expect(w.clock).toBe(50 * 60_000);
  });

  it("waits for a missing run only on the newest version", async () => {
    const w = world({ [sha(1)]: [null], [sha(2)]: [{}], [sha(3)]: [null, running, {}] });
    expect(await gateReleases(w.options)).toEqual(["v0.1.0"]);
    expect(w.released).toEqual(["v0.2.0", "v0.3.0"]);
  });

  it("holds the newest version when its run never appears", async () => {
    const w = world({ [sha(1)]: [{}], [sha(2)]: [{}], [sha(3)]: [null] });
    expect(await gateReleases({ ...w.options, missingGraceMs: 90_000 })).toEqual(["v0.3.0"]);
    expect(w.clock).toBe(90_000);
  });

  it("tries again after a failed API call", async () => {
    const w = world({ [sha(1)]: [new Error("502"), {}], [sha(2)]: [{}], [sha(3)]: [{}] });
    expect(await gateReleases(w.options)).toEqual([]);
    expect(w.released).toEqual(["v0.2.0", "v0.3.0", "v0.1.0"]);
  });

  it("only looks in a dry run, and holds what it can't read", async () => {
    const w = world({ [sha(1)]: [new Error("no GitHub")], [sha(2)]: [running], [sha(3)]: [{}] });
    const log: string[] = [];
    const held = await gateReleases({ ...w.options, wait: false, log: (l: string) => log.push(l) });
    expect(held).toEqual(["v0.1.0", "v0.2.0"]);
    expect(w.released).toEqual(["v0.3.0"]);
    expect(w.clock).toBe(0);
    expect(log.join("\n")).toContain(`Couldn't read CI for ${sha(1)}`);
    expect(log.join("\n")).toContain("would wait");
  });
});
