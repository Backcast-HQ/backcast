// The update notice (issue #192): owners and admins are told when a newer Backcast release is out,
// prominently when one fixes security issues. The worker's daily check keeps what GitHub said in
// release_check (system role only); this reads it and compares it with the version the app runs.
// Anything that goes wrong here shows no notice: it never stops a page.
import {
  releaseVersion,
  updateCheckEnabled,
  updateNotice,
  type ReleaseCheck,
  type UpdateNotice,
} from "@backcast/core/updates";
import type { MembershipRole } from "@backcast/db";
import { getSystemDb } from "./db.ts";
import { DISMISSED_COOKIE, SNOOZED_COOKIE } from "./update-cookies.ts";

export type { UpdateNotice };

/** One read per process a minute is plenty for a check that runs daily. */
const CACHE_MS = 60_000;
let cached: { at: number; check: ReleaseCheck | null } | undefined;

type Env = Record<string, string | undefined>;

/**
 * The version the app runs: BACKCAST_VERSION, which the image sets. The browser checks run a
 * build from a checkout, so outside production BACKCAST_E2E_VERSION stands in for it.
 */
export function runningVersion(env: Env = process.env): string | undefined {
  if (env.NODE_ENV !== "production" && releaseVersion(env.BACKCAST_E2E_VERSION)) {
    return env.BACKCAST_E2E_VERSION;
  }
  return env.BACKCAST_VERSION;
}

function checkOn(env: Env): boolean {
  try {
    return updateCheckEnabled(env.BACKCAST_UPDATE_CHECK);
  } catch {
    // The worker refuses to start with a bad value; the app just shows nothing.
    return false;
  }
}

export interface NoticeOptions {
  env?: Env;
  read?: () => Promise<ReleaseCheck | null>;
  now?: () => number;
  /** The cookies this person's browser sent: what they dismissed or put off. */
  cookie?: (name: string) => string | undefined;
}

/**
 * The notice for someone with `role` in a workspace, or null: for members, with the check off,
 * on the newest release or a dev build, when they dismissed it (or put a security one off for the
 * day), and when the database can't be read.
 */
export async function currentUpdateNotice(
  role: MembershipRole,
  options: NoticeOptions = {},
): Promise<UpdateNotice | null> {
  const env = options.env ?? process.env;
  if (role !== "owner" && role !== "admin") return null;
  if (!checkOn(env)) return null;
  const running = runningVersion(env);
  if (!releaseVersion(running)) return null;
  const check = await lastCheck(env, options);
  const notice = updateNotice(running, check);
  if (!notice) return null;
  const cookie = options.cookie ?? (() => undefined);
  if (notice.kind === "update" && cookie(DISMISSED_COOKIE) === notice.latest) return null;
  if (notice.kind === "security" && cookie(SNOOZED_COOKIE) === notice.latest) return null;
  return notice;
}

async function lastCheck(env: Env, options: NoticeOptions): Promise<ReleaseCheck | null> {
  const now = (options.now ?? Date.now)();
  // Cached in production only, so the browser checks see a row as soon as they write it.
  const caching = env.NODE_ENV === "production" && !options.read;
  if (caching && cached && now - cached.at < CACHE_MS) return cached.check;
  let check: ReleaseCheck | null;
  try {
    check = await (options.read ?? (() => getSystemDb().releases.latest()))();
  } catch {
    check = null;
  }
  if (caching) cached = { at: now, check };
  return check;
}
