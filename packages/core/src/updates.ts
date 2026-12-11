// Update notices for self-hosted installs (issue #192). The worker asks GitHub's public releases
// API once a day for Backcast's releases, sending nothing about the install, and keeps the newest
// release and the newest security release. The app compares them with the version it runs.
//
// A security release is one whose notes carry SECURITY_MARKER on a line of its own, which the
// release workflow writes for a changeset with a "Security:" paragraph (scripts/upgrade-notes.mjs).
import { z } from "zod";

/** Backcast's releases on GitHub. */
export const RELEASES_URL = "https://github.com/Backcast-HQ/backcast/releases";
/** The public releases API for Backcast: newest first, no token needed. */
export const RELEASES_API_URL = "https://api.github.com/repos/Backcast-HQ/backcast/releases";
/** How to upgrade a self-hosted install. */
export const UPGRADING_URL = "https://docs.backcasthq.com/get-started/upgrading";
/** Must match SECURITY_MARKER in scripts/upgrade-notes.mjs, which writes it. */
export const SECURITY_MARKER = "<!-- backcast:security-release -->";

/** Whether BACKCAST_UPDATE_CHECK turns the update check on. On unless set to off. */
export function updateCheckEnabled(value: string | undefined): boolean {
  const v = (value ?? "").trim().toLowerCase();
  if (v === "" || v === "on") return true;
  if (v === "off") return false;
  throw new Error(`BACKCAST_UPDATE_CHECK must be "on" or "off", not "${value}"`);
}

const VERSION = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})(?:-([0-9A-Za-z.-]{1,64}))?$/;

/**
 * A release version without its "v", or null for anything else: "dev", unset, or a build that
 * isn't a release.
 */
export function releaseVersion(value: string | undefined | null): string | null {
  const v = (value ?? "").trim();
  return VERSION.test(v) ? v.replace(/^v/, "") : null;
}

/**
 * Orders two release versions: negative when a is older, positive when newer, 0 when the same. A
 * prerelease is older than its release; prereleases compare by their text.
 */
export function compareVersions(a: string, b: string): number {
  const pa = VERSION.exec(a);
  const pb = VERSION.exec(b);
  if (!pa || !pb) throw new Error(`not a release version: ${pa ? b : a}`);
  for (const i of [1, 2, 3]) {
    const d = Number(pa[i]) - Number(pb[i]);
    if (d !== 0) return d;
  }
  const [ra, rb] = [pa[4], pb[4]];
  if (ra === rb) return 0;
  if (ra === undefined) return 1;
  if (rb === undefined) return -1;
  return ra < rb ? -1 : 1;
}

/** A release's page on GitHub. Release tags are always v<version>. */
export const releaseUrl = (version: string) => `${RELEASES_URL}/tag/v${version}`;

/** Whether a release's notes mark it a security release: the marker on a line of its own. */
export function isSecurityRelease(notes: string): boolean {
  return notes.split("\n").some((line) => line.trim() === SECURITY_MARKER);
}

/** What one check found: the newest release, and the newest that fixes security issues. */
export interface ReleaseCheck {
  latestVersion: string;
  /** Null when none of the releases read is a security release. */
  securityVersion: string | null;
}

const githubRelease = z.object({
  tag_name: z.string(),
  draft: z.boolean().optional(),
  prerelease: z.boolean().optional(),
  body: z.string().nullable().optional(),
});

/**
 * Reads GitHub's list of releases. Drafts, prereleases and tags that aren't versions are left out.
 * Null when the list has no release, or isn't a list of releases.
 */
export function readReleases(json: unknown): ReleaseCheck | null {
  const parsed = z.array(z.unknown()).safeParse(json);
  if (!parsed.success) return null;
  let latest: string | null = null;
  let security: string | null = null;
  for (const item of parsed.data) {
    const release = githubRelease.safeParse(item);
    if (!release.success || release.data.draft || release.data.prerelease) continue;
    const version = releaseVersion(release.data.tag_name);
    if (!version) continue;
    if (!latest || compareVersions(version, latest) > 0) latest = version;
    if (
      isSecurityRelease(release.data.body ?? "") &&
      (!security || compareVersions(version, security) > 0)
    ) {
      security = version;
    }
  }
  return latest ? { latestVersion: latest, securityVersion: security } : null;
}

/** What owners and admins are told, or null when they run the newest release. */
export interface UpdateNotice {
  /** security: a release newer than the running one fixes security issues. */
  kind: "update" | "security";
  running: string;
  latest: string;
  /** The release to read: the newest, whose notes link back to earlier ones. */
  notesUrl: string;
}

/**
 * The notice for an install running `running`, from the last check. Nothing for a build that
 * isn't a release, nor when no check has run. Any security release newer than the running version
 * makes it a security notice, even when a later ordinary release is the newest.
 */
export function updateNotice(
  running: string | undefined,
  check: ReleaseCheck | null,
): UpdateNotice | null {
  const current = releaseVersion(running);
  if (!current || !check) return null;
  const latest = releaseVersion(check.latestVersion);
  if (!latest || compareVersions(latest, current) <= 0) return null;
  const security = releaseVersion(check.securityVersion);
  return {
    kind: security && compareVersions(security, current) > 0 ? "security" : "update",
    running: current,
    latest,
    notesUrl: releaseUrl(latest),
  };
}
