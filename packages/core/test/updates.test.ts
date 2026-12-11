import { describe, expect, it } from "vitest";
import {
  compareVersions,
  isSecurityRelease,
  readReleases,
  releaseVersion,
  SECURITY_MARKER,
  updateCheckEnabled,
  updateNotice,
} from "../src/updates.ts";

const release = (tag: string, body = "", over: Record<string, unknown> = {}) => ({
  tag_name: tag,
  body,
  draft: false,
  prerelease: false,
  ...over,
});
const SECURE = `${SECURITY_MARKER}\n> [!CAUTION]\n> **Security release.**`;

describe("updateCheckEnabled", () => {
  it("is on unless set to off, and refuses anything else", () => {
    expect(updateCheckEnabled(undefined)).toBe(true);
    expect(updateCheckEnabled("")).toBe(true);
    expect(updateCheckEnabled("on")).toBe(true);
    expect(updateCheckEnabled("off")).toBe(false);
    expect(updateCheckEnabled(" OFF ")).toBe(false);
    expect(() => updateCheckEnabled("no")).toThrow(/BACKCAST_UPDATE_CHECK/);
  });
});

describe("versions", () => {
  it("reads release versions, with or without v, and nothing else", () => {
    expect(releaseVersion("v0.12.0")).toBe("0.12.0");
    expect(releaseVersion("0.12.0")).toBe("0.12.0");
    expect(releaseVersion("1.0.0-rc.1")).toBe("1.0.0-rc.1");
    for (const v of [undefined, null, "", "dev", "0.12", "latest", "v0.12.0 extra"]) {
      expect(releaseVersion(v)).toBeNull();
    }
  });

  it("orders by number, not text, with a prerelease before its release", () => {
    expect(compareVersions("0.10.0", "0.9.0")).toBeGreaterThan(0);
    expect(compareVersions("0.9.1", "0.9.0")).toBeGreaterThan(0);
    expect(compareVersions("1.0.0", "0.99.99")).toBeGreaterThan(0);
    expect(compareVersions("0.12.0", "0.12.0")).toBe(0);
    expect(compareVersions("1.0.0-rc.1", "1.0.0")).toBeLessThan(0);
    expect(compareVersions("1.0.0-rc.1", "1.0.0-rc.2")).toBeLessThan(0);
    expect(() => compareVersions("dev", "1.0.0")).toThrow();
  });
});

describe("isSecurityRelease", () => {
  it("needs the marker on a line of its own", () => {
    expect(isSecurityRelease(SECURE)).toBe(true);
    expect(isSecurityRelease(`  ${SECURITY_MARKER}  \r\nFixed.`)).toBe(true);
    expect(isSecurityRelease(`Mentions ${SECURITY_MARKER} inline.`)).toBe(false);
    expect(isSecurityRelease("### Patch Changes")).toBe(false);
  });
});

describe("readReleases", () => {
  it("finds the newest release and the newest security release", () => {
    expect(
      readReleases([
        release("v0.14.0"),
        release("v0.13.1", SECURE),
        release("v0.13.0"),
        release("v0.12.2", SECURE),
      ]),
    ).toEqual({ latestVersion: "0.14.0", securityVersion: "0.13.1" });
  });

  it("orders by version, not by the list's order", () => {
    expect(readReleases([release("v0.9.0"), release("v0.10.0", SECURE)])).toEqual({
      latestVersion: "0.10.0",
      securityVersion: "0.10.0",
    });
  });

  it("leaves out drafts, prereleases and tags that aren't versions", () => {
    expect(
      readReleases([
        release("v1.0.0", SECURE, { draft: true }),
        release("v0.13.0-rc.1", SECURE, { prerelease: true }),
        release("nightly", SECURE),
        { name: "not a release" },
        release("v0.12.0", null as unknown as string),
      ]),
    ).toEqual({ latestVersion: "0.12.0", securityVersion: null });
  });

  it("is null for an empty list or anything that isn't one", () => {
    expect(readReleases([])).toBeNull();
    expect(readReleases({ message: "API rate limit exceeded" })).toBeNull();
    expect(readReleases("<html>")).toBeNull();
    expect(readReleases([release("nightly")])).toBeNull();
  });
});

describe("updateNotice", () => {
  const check = (latestVersion: string, securityVersion: string | null = null) => ({
    latestVersion,
    securityVersion,
  });

  it("says nothing on the newest release, a newer build, a dev build or before any check", () => {
    expect(updateNotice("0.12.0", check("0.12.0"))).toBeNull();
    expect(updateNotice("0.13.0", check("0.12.0", "0.12.0"))).toBeNull();
    expect(updateNotice("dev", check("0.12.0"))).toBeNull();
    expect(updateNotice(undefined, check("0.12.0"))).toBeNull();
    expect(updateNotice("0.12.0", null)).toBeNull();
  });

  it("is a quiet update when no newer release fixes security issues", () => {
    expect(updateNotice("v0.12.0", check("0.13.0", "0.12.0"))).toEqual({
      kind: "update",
      running: "0.12.0",
      latest: "0.13.0",
      notesUrl: "https://github.com/Backcast-HQ/backcast/releases/tag/v0.13.0",
    });
  });

  it("is a security notice when any newer release fixes security issues", () => {
    expect(updateNotice("0.12.0", check("0.14.0", "0.12.1"))?.kind).toBe("security");
    expect(updateNotice("0.12.0", check("0.12.1", "0.12.1"))).toMatchObject({
      kind: "security",
      latest: "0.12.1",
    });
  });
});
