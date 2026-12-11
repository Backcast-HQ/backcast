// Decides whether a commit may be released: only when CI passed on it. Used by release.mjs, which
// passes in the GitHub API call and the clock, so the decision can be tested without either.
//
// A commit's CI is the newest run of the CI workflow (.github/workflows/ci.yml, named "CI") for
// that sha, on a push to main. Matched by file, not name, which `run-name:` could change. GitHub
// reports a run's latest attempt, so a re-run that went green counts as passed.

export const CI_WORKFLOW_PATH = ".github/workflows/ci.yml";
export const CI_BRANCH = "main";
/** How often to look again while CI is running. */
export const POLL_INTERVAL_MS = 30_000;
/** How long one release run waits for CI in all: the browser job alone can take 45 minutes. */
export const WAIT_LIMIT_MS = 50 * 60_000;
/** How long a missing run is waited for, in case CI hasn't registered the push yet. */
export const MISSING_GRACE_MS = 3 * 60_000;
/** Failed API calls in a row before giving up. */
export const MAX_API_ERRORS = 3;

/** The run that decides a commit's CI, from the GitHub API's workflow runs, or null. */
export function ciRunFor(runs, sha) {
  return (
    runs
      .filter(
        (r) =>
          r.path === CI_WORKFLOW_PATH &&
          r.event === "push" &&
          r.head_branch === CI_BRANCH &&
          r.head_sha === sha,
      )
      .sort((a, b) => b.id - a.id)[0] ?? null
  );
}

/**
 * passed: CI concluded success. failed: it finished any other way (failure, cancelled, timed
 * out, skipped). pending: queued or running, a re-run included. missing: no run.
 */
export function ciState(run) {
  if (!run) return "missing";
  if (run.status !== "completed") return "pending";
  return run.conclusion === "success" ? "passed" : "failed";
}

/**
 * Looks up a commit's CI, waiting while it's pending (or missing, for a short grace) until
 * `deadline`. With `wait: false` (a dry run) it looks once. Resolves to
 * `{ state, run, timedOut }`; only `state: "passed"` may be released.
 */
export async function waitForCi({
  sha,
  listRuns,
  now,
  sleep,
  deadline,
  wait = true,
  intervalMs = POLL_INTERVAL_MS,
  missingGraceMs = MISSING_GRACE_MS,
  maxErrors = MAX_API_ERRORS,
  log = () => {},
}) {
  const start = now();
  let errors = 0;
  for (;;) {
    let run;
    try {
      run = ciRunFor(await listRuns(sha), sha);
      errors = 0;
    } catch (error) {
      errors += 1;
      if (!wait || errors >= maxErrors) throw error;
      log(`Couldn't read CI for ${sha} (${error.message}); trying again.`);
      await sleep(intervalMs);
      continue;
    }
    const state = ciState(run);
    if (state === "passed" || state === "failed" || !wait) return { state, run, timedOut: false };
    if (state === "missing" && now() - start >= missingGraceMs) {
      return { state, run, timedOut: false };
    }
    if (now() >= deadline) return { state, run, timedOut: true };
    log(
      state === "pending"
        ? `CI is ${run.status} on ${sha} (${run.html_url}); waiting.`
        : `No CI run for ${sha} yet; waiting.`,
    );
    await sleep(Math.max(0, Math.min(intervalMs, deadline - now())));
  }
}

/** One line saying what the gate decided for a release, for the log. */
export function describeCi(tag, sha, { state, run }, { dryRun = false } = {}) {
  const where = run ? ` (${run.html_url})` : "";
  switch (state) {
    case "passed":
      return `CI passed on ${sha}${where}: ${dryRun ? "would release" : "releasing"} ${tag}.`;
    case "pending":
      return dryRun
        ? `CI is ${run.status} on ${sha}${where}: would wait for it before releasing ${tag}.`
        : `CI was still ${run.status} on ${sha}${where} when the wait ran out: ${tag} not ` +
            `released. When CI passes, the release run its success starts makes it.`;
    case "failed":
      return (
        `CI ${run.conclusion} on ${sha}${where}: ${dryRun ? "would not release" : "not releasing"} ` +
        `${tag}. Re-run CI on that commit, and once it passes the release is made.`
      );
    default:
      return (
        `No CI run on a push to ${CI_BRANCH} for ${sha}: ${dryRun ? "would not release" : "not releasing"} ` +
        `${tag}. Only a commit CI passed on is released.`
      );
  }
}

/**
 * Gates every planned release (oldest first, from planReleases) on its commit's CI and calls
 * `release(entry)` for each that passed. Resolves to the tags held back.
 *
 * It looks at them all once first, so a release whose CI already settled is made or held at
 * once, not after waiting on another. Then it waits, up to the one shared `deadline`, for those
 * whose CI is still running, and for a missing run only on the newest version: the push that
 * just set it may not have its CI run yet, while an older commit's missing run won't appear.
 * Releasing a newer version while an older one is held is safe: `latest` is worked out over
 * every version, held ones too, so it never goes back. With `wait: false` (a dry run) it only
 * looks, and a CI it can't read counts as held.
 */
export async function gateReleases({
  plan,
  listRuns,
  release,
  now,
  sleep,
  deadline,
  wait = true,
  log = () => {},
  ...options
}) {
  const held = [];
  const later = [];
  const look = { ...options, listRuns, now, sleep, deadline };
  const settle = async (entry, ci) => {
    log(describeCi(entry.tag, entry.commit, ci, { dryRun: !wait }));
    if (ci.state === "passed") await release(entry);
    else held.push(entry.tag);
  };
  const newest = plan.at(-1);
  for (const entry of plan) {
    let ci;
    try {
      ci = await waitForCi({ ...look, sha: entry.commit, wait: false });
    } catch (error) {
      if (wait) {
        later.push(entry);
      } else {
        log(
          `Couldn't read CI for ${entry.commit} (${error.message}): can't say about ${entry.tag}.`,
        );
        held.push(entry.tag);
      }
      continue;
    }
    if (wait && (ci.state === "pending" || (ci.state === "missing" && entry === newest))) {
      later.push(entry);
    } else {
      await settle(entry, ci);
    }
  }
  for (const entry of later) {
    await settle(entry, await waitForCi({ ...look, sha: entry.commit, log }));
  }
  return held;
}
