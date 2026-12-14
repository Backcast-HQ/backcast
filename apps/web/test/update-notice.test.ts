import { describe, expect, it } from "vitest";
import { DISMISSED_COOKIE, SNOOZED_COOKIE } from "../lib/update-cookies.ts";
import { currentUpdateNotice, runningVersion } from "../lib/update-notice.ts";

const PROD = { NODE_ENV: "production", BACKCAST_VERSION: "0.12.0" };
const newer = async () => ({ latestVersion: "0.13.0", securityVersion: null });
const secure = async () => ({ latestVersion: "0.13.0", securityVersion: "0.12.1" });
const cookies =
  (jar: Record<string, string>) =>
  (name: string): string | undefined =>
    jar[name];

describe("currentUpdateNotice", () => {
  it("tells owners and admins, never members", async () => {
    for (const role of ["owner", "admin"] as const) {
      expect(await currentUpdateNotice(role, { env: PROD, read: newer })).toEqual({
        kind: "update",
        running: "0.12.0",
        latest: "0.13.0",
        notesUrl: "https://github.com/Backcast-HQ/backcast/releases/tag/v0.13.0",
      });
    }
    let read = false;
    expect(
      await currentUpdateNotice("member", {
        env: PROD,
        read: async () => {
          read = true;
          return newer();
        },
      }),
    ).toBeNull();
    expect(read).toBe(false);
  });

  it("is a security notice when a newer release fixes security issues", async () => {
    expect((await currentUpdateNotice("owner", { env: PROD, read: secure }))?.kind).toBe(
      "security",
    );
  });

  it("shows nothing with the check off, or set to something it can't read", async () => {
    for (const value of ["off", "nope"]) {
      const env = { ...PROD, BACKCAST_UPDATE_CHECK: value };
      expect(await currentUpdateNotice("owner", { env, read: newer })).toBeNull();
    }
  });

  it("shows nothing on a dev build, before any check, or when the database fails", async () => {
    const dev = { NODE_ENV: "production" };
    expect(await currentUpdateNotice("owner", { env: dev, read: newer })).toBeNull();
    expect(await currentUpdateNotice("owner", { env: PROD, read: async () => null })).toBeNull();
    const failing = async () => {
      throw new Error("connection refused");
    };
    expect(await currentUpdateNotice("owner", { env: PROD, read: failing })).toBeNull();
  });

  it("leaves out an ordinary notice dismissed for that version, not a newer one", async () => {
    const dismissed = cookies({ [DISMISSED_COOKIE]: "0.13.0" });
    expect(
      await currentUpdateNotice("owner", { env: PROD, read: newer, cookie: dismissed }),
    ).toBeNull();
    const older = cookies({ [DISMISSED_COOKIE]: "0.12.5" });
    expect(
      await currentUpdateNotice("owner", { env: PROD, read: newer, cookie: older }),
    ).not.toBeNull();
  });

  it("brings a security notice back despite a dismissal; only a day's snooze hides it", async () => {
    const dismissed = cookies({ [DISMISSED_COOKIE]: "0.13.0" });
    expect(
      (await currentUpdateNotice("owner", { env: PROD, read: secure, cookie: dismissed }))?.kind,
    ).toBe("security");
    const snoozed = cookies({ [SNOOZED_COOKIE]: "0.13.0" });
    expect(
      await currentUpdateNotice("owner", { env: PROD, read: secure, cookie: snoozed }),
    ).toBeNull();
  });
});

describe("runningVersion", () => {
  it("is BACKCAST_VERSION, with the browser checks' stand-in only outside production", () => {
    expect(runningVersion({ BACKCAST_VERSION: "0.12.0" })).toBe("0.12.0");
    expect(runningVersion({ NODE_ENV: "development", BACKCAST_E2E_VERSION: "0.1.0" })).toBe(
      "0.1.0",
    );
    expect(
      runningVersion({
        NODE_ENV: "production",
        BACKCAST_VERSION: "0.12.0",
        BACKCAST_E2E_VERSION: "0.1.0",
      }),
    ).toBe("0.12.0");
  });
});
