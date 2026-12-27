import { describe, expect, it } from "vitest";
import {
  accessEnding,
  activeAgo,
  canChangeRoles,
  canInvite,
  canRemove,
  canSeeActivity,
  invitationLink,
  parseInvite,
} from "../lib/members.ts";

describe("members rules", () => {
  it("lets owners and admins invite, and only owners change roles", () => {
    expect([canInvite("owner"), canInvite("admin"), canInvite("member")]).toEqual([
      true,
      true,
      false,
    ]);
    expect([canChangeRoles("owner"), canChangeRoles("admin")]).toEqual([true, false]);
  });

  it("lets owners remove anyone, admins only members, and everyone themselves", () => {
    const owner = { id: "o", role: "owner" } as const;
    const admin = { id: "a", role: "admin" } as const;
    const member = { id: "m", role: "member" } as const;
    expect(canRemove(owner, admin)).toBe(true);
    expect(canRemove(admin, member)).toBe(true);
    expect(canRemove(admin, owner)).toBe(false);
    expect(canRemove(admin, { id: "a2", role: "admin" })).toBe(false);
    expect(canRemove(member, member)).toBe(true);
    expect(canRemove(member, admin)).toBe(false);
  });
});

describe("parseInvite", () => {
  it("takes a trimmed, lowercase address and admin or member", () => {
    expect(parseInvite({ email: " Sam@Example.COM ", role: "admin" }, "admin")).toEqual({
      ok: true,
      data: { email: "sam@example.com", role: "admin" },
    });
  });

  it("refuses a bad address, the owner role, and a member inviting", () => {
    expect(parseInvite({ email: "sam", role: "member" }, "owner")).toMatchObject({
      field: "email",
    });
    expect(parseInvite({ email: "sam@example.com", role: "owner" }, "owner")).toMatchObject({
      field: "role",
    });
    expect(parseInvite({ email: "sam@example.com", role: "member" }, "member")).toMatchObject({
      ok: false,
    });
  });

  it("makes the link on the install's address", () => {
    expect(invitationLink("https://backcast.example.com/", "abc")).toBe(
      "https://backcast.example.com/invite/abc",
    );
  });
});

describe("last active", () => {
  const now = new Date("2026-12-11T12:00:00Z");
  const ago = (ms: number) => activeAgo(new Date(now.getTime() - ms), now);
  const HOUR = 60 * 60 * 1000;
  const DAY = 24 * HOUR;

  it("shows only to owners and admins", () => {
    expect([canSeeActivity("owner"), canSeeActivity("admin"), canSeeActivity("member")]).toEqual([
      true,
      true,
      false,
    ]);
  });

  it("says not yet, then how long ago, to the hour it's kept to", () => {
    expect(activeAgo(null, now)).toBe("Not active yet");
    expect(ago(0)).toBe("Active in the last hour");
    expect(ago(59 * 60 * 1000)).toBe("Active in the last hour");
    // A clock slightly ahead of this one is still the last hour, never "in the future".
    expect(ago(-5000)).toBe("Active in the last hour");
    expect(ago(HOUR)).toBe("Active 1 hour ago");
    expect(ago(23 * HOUR + 59 * 60 * 1000)).toBe("Active 23 hours ago");
    expect(ago(DAY)).toBe("Active 1 day ago");
    expect(ago(3 * DAY + 5 * HOUR)).toBe("Active 3 days ago");
    expect(ago(59 * DAY)).toBe("Active 59 days ago");
    expect(ago(60 * DAY)).toBe("Active 2 months ago");
    expect(ago(364 * DAY)).toBe("Active 12 months ago");
    expect(ago(365 * DAY)).toBe("Active over a year ago");
  });
});

describe("what removal revokes", () => {
  const none = { apiKeys: 0, shareLinks: 0, invitations: 0 };
  it("says nothing when there's nothing", () => {
    expect(accessEnding(undefined, false)).toBeNull();
    expect(accessEnding(none, true)).toBeNull();
  });

  it("counts what stops working, for them or for you", () => {
    expect(accessEnding({ ...none, apiKeys: 2, shareLinks: 3 }, false)).toBe(
      "2 API keys and 3 share links they made will stop working.",
    );
    expect(accessEnding({ ...none, shareLinks: 1 }, true)).toBe(
      "1 share link you made will stop working.",
    );
    expect(accessEnding({ apiKeys: 1, shareLinks: 2, invitations: 1 }, false)).toBe(
      "1 API key, 2 share links and 1 invitation they made will stop working.",
    );
  });
});
