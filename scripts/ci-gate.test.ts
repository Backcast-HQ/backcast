import { describe, expect, it } from "vitest";
import { ciRunFor, ciState, describeCi, waitForCi } from "./ci-gate.mjs";

const SHA = "a".repeat(40);
const OTHER = "b".repeat(40);

type Run = {
  id: number;
  name: string;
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
    name: "CI",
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
  it("takes only the CI workflow's push run on main for that commit", () => {
    const runs = [
      ciRun({ id: 1, name: "Release" }),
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
    [ciRun({ conclusion: "cancelled" }), "failed"],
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

  it("holds at once when CI was cancelled", async () => {
    const h = harness([[ciRun({ conclusion: "cancelled" })]]);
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
