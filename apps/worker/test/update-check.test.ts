import type { EmailMessage } from "@backcast/core/email";
import { SECURITY_MARKER, type ReleaseCheck } from "@backcast/core/updates";
import type { StoredReleaseCheck } from "@backcast/db";
import type { PgBoss } from "pg-boss";
import { describe, expect, it } from "vitest";
import {
  checkForUpdates,
  securityReleaseEmail,
  startUpdateCheck,
  stopUpdateCheck,
  UPDATE_CHECK_CRON,
  type UpdateCheckDeps,
} from "../src/update-check.ts";

const NOW = new Date("2026-12-11T06:17:00Z");
const never = new AbortController().signal;
const SECURE = `${SECURITY_MARKER}\n> [!CAUTION]\n> **Security release.**`;

/** The release store in memory, as the database keeps it. */
function memoryStore(owners: string[] | "fail" = ["a@example.com", "b@example.com"]) {
  let row: StoredReleaseCheck | null = null;
  return {
    get row() {
      return row;
    },
    releases: {
      latest: async () => row,
      save: async (check: ReleaseCheck, now: Date) => {
        row = {
          ...check,
          checkedAt: now,
          securityEmailedVersion: row?.securityEmailedVersion ?? null,
        };
      },
      claimSecurityEmail: async (version: string) => {
        if (!row || row.securityEmailedVersion === version) return false;
        row = { ...row, securityEmailedVersion: version };
        return true;
      },
      releaseSecurityEmail: async (version: string, previous: string | null) => {
        if (row?.securityEmailedVersion === version) {
          row = { ...row, securityEmailedVersion: previous };
        }
      },
      ownerEmails: async () => {
        if (owners === "fail") throw new Error("connection lost");
        return owners;
      },
    },
  };
}

function setup(
  respond: () => Response,
  over: Partial<UpdateCheckDeps> = {},
  owners?: string[] | "fail",
) {
  const store = memoryStore(owners);
  const requests: { url: string; init: RequestInit | undefined }[] = [];
  const sent: EmailMessage[] = [];
  const logs: string[] = [];
  const deps: UpdateCheckDeps = {
    boss: {} as PgBoss,
    system: store,
    log: { info: (m) => logs.push(m), warn: (m) => logs.push(m) },
    running: "0.12.0",
    canSend: () => true,
    mail: async (m) => {
      sent.push(m);
    },
    fetch: (async (url: string, init?: RequestInit) => {
      requests.push({ url, init });
      return respond();
    }) as typeof fetch,
    now: () => NOW,
    ...over,
  };
  return { deps, store, requests, sent, logs };
}

const releases =
  (...list: { tag: string; body?: string }[]) =>
  () =>
    Response.json(
      list.map((r) => ({ tag_name: r.tag, body: r.body ?? "", draft: false, prerelease: false })),
    );

describe("checkForUpdates", () => {
  it("asks GitHub's public releases API with nothing about the install", async () => {
    const { deps, requests } = setup(releases({ tag: "v0.13.0" }));
    await checkForUpdates(deps, never);
    expect(requests).toHaveLength(1);
    const [{ url, init }] = requests as [{ url: string; init: RequestInit }];
    expect(url).toBe("https://api.github.com/repos/Backcast-HQ/backcast/releases?per_page=100");
    expect(init.method ?? "GET").toBe("GET");
    expect(init.body).toBeUndefined();
    const headers = new Headers(init.headers);
    expect(headers.get("user-agent")).toBe("Backcast");
    // No version, ID, address or workspace data in any header.
    expect([...headers.keys()].sort()).toEqual(["accept", "user-agent", "x-github-api-version"]);
    expect(JSON.stringify(init.headers)).not.toContain("0.12.0");
  });

  it("keeps the newest release and the newest security release", async () => {
    const { deps, store } = setup(
      releases({ tag: "v0.13.0" }, { tag: "v0.12.1", body: SECURE }, { tag: "v0.12.0" }),
    );
    expect(await checkForUpdates(deps, never)).toEqual({
      latestVersion: "0.13.0",
      securityVersion: "0.12.1",
    });
    expect(store.row).toMatchObject({
      checkedAt: NOW,
      latestVersion: "0.13.0",
      securityVersion: "0.12.1",
    });
  });

  it("fails quietly, keeping the last check, when GitHub doesn't answer with releases", async () => {
    for (const respond of [
      () => new Response("rate limited", { status: 403 }),
      () => Response.json({ message: "Not Found" }),
      () => new Response("<html>", { status: 200 }),
      () => {
        throw new TypeError("fetch failed");
      },
    ]) {
      const { deps, store, logs, sent } = setup(respond);
      await store.releases.save({ latestVersion: "0.12.0", securityVersion: null }, new Date(0));
      await expect(checkForUpdates(deps, never)).resolves.toBeNull();
      expect(store.row?.latestVersion).toBe("0.12.0");
      expect(logs).toEqual(["update check failed; trying again tomorrow"]);
      expect(sent).toEqual([]);
    }
  });

  it("refuses a response too large to be the release list", async () => {
    const big = new Response("[" + " ".repeat(9 * 1024 * 1024) + "]");
    const { deps } = setup(() => big);
    await expect(checkForUpdates(deps, never)).resolves.toBeNull();
  });
});

describe("security release email", () => {
  it("emails every owner once about a newer security release", async () => {
    const { deps, sent } = setup(releases({ tag: "v0.13.0" }, { tag: "v0.12.1", body: SECURE }));
    await checkForUpdates(deps, never);
    expect(sent.map((m) => m.to)).toEqual(["a@example.com", "b@example.com"]);
    expect(sent[0]?.subject).toBe("Security release: upgrade Backcast to 0.13.0");
    // The next day's check finds the same release: no second email.
    await checkForUpdates(deps, never);
    expect(sent).toHaveLength(2);
  });

  it("sends nothing without email set up, on a dev build, or when already past it", async () => {
    for (const over of [
      { canSend: () => false },
      { running: undefined },
      { running: "dev" },
      { running: "0.12.1" },
      { running: "0.13.0" },
    ]) {
      const { deps, sent } = setup(
        releases({ tag: "v0.13.0" }, { tag: "v0.12.1", body: SECURE }),
        over,
      );
      await checkForUpdates(deps, never);
      expect(sent, JSON.stringify(over)).toEqual([]);
    }
  });

  it("sends nothing for an ordinary release", async () => {
    const { deps, sent } = setup(releases({ tag: "v0.13.0" }));
    await checkForUpdates(deps, never);
    expect(sent).toEqual([]);
  });

  it("goes on to the next owner when one send fails, and doesn't send again", async () => {
    let calls = 0;
    const { deps, logs } = setup(releases({ tag: "v0.12.1", body: SECURE }), {
      mail: async () => {
        calls += 1;
        if (calls === 1) throw new Error("SMTP refused");
      },
    });
    await checkForUpdates(deps, never);
    expect(calls).toBe(2);
    expect(logs).toContain("security release email may not have arrived");
    await checkForUpdates(deps, never);
    expect(calls).toBe(2);
  });

  it("tries again the next day when nothing went out", async () => {
    let fail = true;
    const tried: string[] = [];
    const { deps, store } = setup(releases({ tag: "v0.12.1", body: SECURE }), {
      mail: async (m) => {
        tried.push(m.to);
        if (fail) throw Object.assign(new Error("refused"), { code: "EAUTH" });
      },
    });
    await checkForUpdates(deps, never);
    expect(tried).toEqual(["a@example.com", "b@example.com"]);
    expect(store.row?.securityEmailedVersion).toBeNull();
    fail = false;
    await checkForUpdates(deps, never);
    expect(tried).toHaveLength(4);
    expect(store.row?.securityEmailedVersion).toBe("0.12.1");
  });

  it("keeps the claim when a failed send may still have arrived", async () => {
    const { deps, store } = setup(releases({ tag: "v0.12.1", body: SECURE }), {
      mail: async () => {
        throw new Error("timed out after DATA");
      },
    });
    await checkForUpdates(deps, never);
    expect(store.row?.securityEmailedVersion).toBe("0.12.1");
  });

  it("gives the claim back when the owners can't be read", async () => {
    const { deps, store, logs, sent } = setup(
      releases({ tag: "v0.12.1", body: SECURE }),
      {},
      "fail",
    );
    await expect(checkForUpdates(deps, never)).resolves.not.toBeNull();
    expect(sent).toEqual([]);
    expect(store.row?.securityEmailedVersion).toBeNull();
    expect(logs).toContain("security release email failed");
  });

  it("says what's fixed, the running version and how to upgrade, in plain text", () => {
    const message = securityReleaseEmail({
      to: "a@example.com",
      running: "0.12.0",
      security: "0.12.1",
      latest: "0.13.0",
    });
    expect(message.html).toBeUndefined();
    expect(message.text).toContain(
      "Backcast 0.12.1 fixes security issues. This install runs 0.12.0.",
    );
    expect(message.text).toContain("https://github.com/Backcast-HQ/backcast/releases/tag/v0.12.1");
    expect(message.text).toContain("https://docs.backcasthq.com/get-started/upgrading");
    expect(message.text).toContain("BACKCAST_UPDATE_CHECK=off");
  });
});

describe("startUpdateCheck", () => {
  function fakeBoss() {
    const calls: string[] = [];
    const boss = {
      createQueue: async (name: string) => void calls.push(`queue ${name}`),
      work: async (name: string) => {
        calls.push(`work ${name}`);
        return "w";
      },
      schedule: async (name: string, cron: string) => void calls.push(`schedule ${name} ${cron}`),
      unschedule: async (name: string) => void calls.push(`unschedule ${name}`),
      send: async (name: string) => {
        calls.push(`send ${name}`);
        return "id";
      },
    };
    return { boss: boss as unknown as PgBoss, calls };
  }

  it("schedules a daily check, and runs one now when the last is over a day old", async () => {
    for (const [last, runsNow] of [
      [null, true],
      [new Date(NOW.getTime() - 25 * 3_600_000), true],
      [new Date(NOW.getTime() - 3_600_000), false],
    ] as const) {
      const { boss, calls } = fakeBoss();
      const { deps, store } = setup(releases({ tag: "v0.13.0" }), { boss });
      if (last) await store.releases.save({ latestVersion: "0.12.0", securityVersion: null }, last);
      await startUpdateCheck(deps);
      expect(calls).toEqual([
        "queue update.check",
        "work update.check",
        `schedule update.check ${UPDATE_CHECK_CRON}`,
        ...(runsNow ? ["send update.check"] : []),
      ]);
    }
  });

  it("takes the schedule away when turned off", async () => {
    const { boss, calls } = fakeBoss();
    await stopUpdateCheck(boss);
    expect(calls).toEqual(["unschedule update.check"]);
  });
});
