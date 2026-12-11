// The update check (issue #192): once a day the worker asks GitHub's public releases API for
// Backcast's releases and keeps the newest, and the newest security release, in release_check,
// where the web app can read them. The request carries nothing about the install: no version, no ID, no
// workspace data, and a generic User-Agent. BACKCAST_UPDATE_CHECK=off turns it off.
//
// It fails quietly: GitHub down, rate limited or unreachable is logged once at info and tried
// again the next day, never retried in a loop or reported as an error, and nobody is told.
//
// When a release newer than the one running fixes security issues, each workspace owner is
// emailed about it once, if email is set up. Only the newest 100 releases are read.
import { sentNothing, type EmailMessage } from "@backcast/core/email";
import {
  compareVersions,
  readReleases,
  releaseUrl,
  releaseVersion,
  RELEASES_API_URL,
  UPGRADING_URL,
  type ReleaseCheck,
} from "@backcast/core/updates";
import { jobs, sendJob, workJob, type SystemDatabase } from "@backcast/db";
import type { PgBoss } from "pg-boss";

/** Daily, at an odd minute so installs don't all ask at the top of the hour. */
export const UPDATE_CHECK_CRON = "17 6 * * *";
/** A check older than this when the worker starts runs again right away. */
const STALE_MS = 24 * 3_600_000;
const FETCH_TIMEOUT_MS = 30_000;
/** A hundred releases with their notes are well under this. */
const MAX_BYTES = 8 * 1024 * 1024;

type Log = {
  info: (msg: string, fields?: Record<string, unknown>) => void;
  warn: (msg: string, fields?: Record<string, unknown>) => void;
};

export interface UpdateCheckDeps {
  boss: PgBoss;
  system: Pick<SystemDatabase, "releases">;
  log: Log;
  /** The version this worker runs (BACKCAST_VERSION); emails go only from a release build. */
  running: string | undefined;
  /** Whether email is set up; without it, no security email. */
  canSend: () => boolean;
  mail: (message: EmailMessage) => Promise<void>;
  fetch?: typeof fetch;
  now?: () => Date;
}

/** Registers the job, schedules it daily, and runs it now when the last check is a day old. */
export async function startUpdateCheck(deps: UpdateCheckDeps): Promise<void> {
  const { boss } = deps;
  await boss.createQueue(jobs.updateCheck.name, {
    policy: "exclusive",
    // A failure waits for the next day: GitHub's unauthenticated limit is per address.
    retryLimit: 0,
    expireInSeconds: 10 * 60,
  });
  await workJob(boss, jobs.updateCheck, async (_payload, { signal }) => {
    await checkForUpdates(deps, signal);
  });
  await boss.schedule(jobs.updateCheck.name, UPDATE_CHECK_CRON);
  const last = await deps.system.releases.latest();
  const now = (deps.now?.() ?? new Date()).getTime();
  if (!last || now - last.checkedAt.getTime() > STALE_MS) {
    await sendJob(boss, jobs.updateCheck, {});
  }
}

/** Takes the schedule away, for a worker started with the check off. */
export async function stopUpdateCheck(boss: PgBoss): Promise<void> {
  await boss.unschedule(jobs.updateCheck.name);
}

/**
 * One check: reads the releases, keeps what it found, and emails owners about a new security
 * release. Never throws: returns what it found, or null when the check failed.
 */
export async function checkForUpdates(
  deps: UpdateCheckDeps,
  signal: AbortSignal,
): Promise<ReleaseCheck | null> {
  let found: ReleaseCheck | null;
  try {
    found = readReleases(await download(deps.fetch ?? fetch, signal));
    if (!found) throw new Error("no releases in the response");
    await deps.system.releases.save(found, deps.now?.() ?? new Date());
  } catch (error) {
    deps.log.info("update check failed; trying again tomorrow", {
      error: error instanceof Error ? error.message : "unknown",
    });
    return null;
  }
  deps.log.info("update check done", { ...found, running: deps.running ?? "dev" });
  try {
    await emailSecurityRelease(deps, found);
  } catch (error) {
    deps.log.warn("security release email failed", {
      error: error instanceof Error ? error.name : "unknown",
    });
  }
  return found;
}

/** The request: Backcast's public releases, with nothing about who asks. */
async function download(fetchFn: typeof fetch, signal: AbortSignal): Promise<unknown> {
  const response = await fetchFn(`${RELEASES_API_URL}?per_page=100`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)]),
    headers: {
      "user-agent": "Backcast",
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
    },
    redirect: "follow",
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`GitHub releases: HTTP ${response.status}`);
  }
  if (Number(response.headers.get("content-length") ?? 0) > MAX_BYTES) {
    await response.body?.cancel();
    throw new Error("GitHub releases: response too large");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("GitHub releases: empty response");
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new Error("GitHub releases: response too large");
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

/**
 * Emails every workspace owner once about the newest security release, when it's newer than the
 * running version and email is set up. The version is claimed before anything is sent, so two
 * checks never both send. When surely nothing went out (no owners could be read, or the SMTP
 * server refused every send), the claim is given back and the next day's check tries again; one owner's failed send alone
 * isn't retried, so the others don't get it twice.
 */
async function emailSecurityRelease(deps: UpdateCheckDeps, found: ReleaseCheck): Promise<void> {
  const running = releaseVersion(deps.running);
  const security = releaseVersion(found.securityVersion);
  if (!running || !security || compareVersions(security, running) <= 0) return;
  if (!deps.canSend()) return;
  const previous = (await deps.system.releases.latest())?.securityEmailedVersion ?? null;
  if (!(await deps.system.releases.claimSecurityEmail(security))) return;
  let owners: string[];
  try {
    owners = await deps.system.releases.ownerEmails();
  } catch (error) {
    await deps.system.releases.releaseSecurityEmail(security, previous);
    throw error;
  }
  let sent = 0;
  // Sends that failed in a way the SMTP server may still have taken them.
  let unsure = 0;
  for (const to of owners) {
    try {
      await deps.mail(securityReleaseEmail({ to, running, security, latest: found.latestVersion }));
      sent += 1;
    } catch (error) {
      const nothing = sentNothing(error);
      if (!nothing) unsure += 1;
      deps.log.warn(
        nothing ? "security release email not sent" : "security release email may not have arrived",
        { error: error instanceof Error ? error.name : "unknown" },
      );
    }
  }
  if (sent === 0 && unsure === 0 && owners.length > 0) {
    await deps.system.releases.releaseSecurityEmail(security, previous);
    deps.log.warn("security release email not sent to anyone; trying again tomorrow", {
      version: security,
    });
    return;
  }
  deps.log.info("security release emailed to workspace owners", {
    version: security,
    owners: owners.length,
    sent,
  });
}

/** The email, plain text. Versions come from the release tags, already checked to be versions. */
export function securityReleaseEmail(input: {
  to: string;
  running: string;
  security: string;
  latest: string;
}): EmailMessage {
  const { running, security, latest } = input;
  return {
    to: input.to,
    subject: `Security release: upgrade Backcast to ${latest}`,
    text: [
      `Backcast ${security} fixes security issues. This install runs ${running}.`,
      "",
      `Upgrade to ${latest}, the newest release, as soon as you can.`,
      "",
      `What's fixed: ${releaseUrl(security)}`,
      `How to upgrade: ${UPGRADING_URL}`,
      "",
      "You get this email once per security release as an owner of a workspace on this Backcast " +
        "install. Its administrator can turn update checks off with BACKCAST_UPDATE_CHECK=off.",
    ].join("\n"),
  };
}
