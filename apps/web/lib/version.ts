/** Backcast's releases on GitHub. */
export const RELEASES_URL = "https://github.com/Backcast-HQ/backcast/releases";

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/**
 * The running version for the foot of the menu, and where it links: that release's page, or the
 * releases list for a build from a checkout ("dev", BACKCAST_VERSION unset) or anything that isn't
 * a release version. Read on the server, as /api/health does; the image sets BACKCAST_VERSION.
 */
export function versionLink(version: string | undefined): {
  label: string;
  href: string;
} {
  const v = (version ?? "").trim().replace(/^v/, "");
  if (v === "" || v === "dev") return { label: "Backcast dev", href: RELEASES_URL };
  if (!SEMVER.test(v)) return { label: `Backcast ${v}`, href: RELEASES_URL };
  return { label: `Backcast v${v}`, href: `${RELEASES_URL}/tag/v${v}` };
}
