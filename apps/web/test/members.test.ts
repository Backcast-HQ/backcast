import { describe, expect, it } from "vitest";
import {
  accessEnded,
  accessNarrowing,
  accessRefusal,
  brandChoices,
  pickedFor,
  type Access,
  parseAccess,
  ROLE_COPY,
  roleHelp,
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
    expect(canRemove(admin, { id: "c", role: "client" })).toBe(true);
    expect(canRemove({ id: "c", role: "client" }, member)).toBe(false);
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
      data: { email: "sam@example.com", role: "admin", brandIds: null },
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

describe("roles and brands (ADR 0060)", () => {
  const acorn = "11111111-1111-4111-8111-111111111111";
  const birch = "22222222-2222-4222-8222-222222222222";
  const cedar = "33333333-3333-4333-8333-333333333333";
  const roles = ["owner", "admin", "member", "client"] as const;

  it("gives owners and admins every brand, and a member every one unless some are chosen", () => {
    for (const role of ["owner", "admin", "member"]) {
      expect(parseAccess({ role }, roles)).toEqual({ ok: true, data: { role, brandIds: null } });
    }
    // Brands posted for an admin mean nothing: they have every one.
    expect(parseAccess({ role: "admin", scope: "some", brands: [acorn] }, roles)).toMatchObject({
      data: { brandIds: null },
    });
    expect(
      parseAccess({ role: "member", scope: "some", brands: [acorn, acorn] }, roles),
    ).toMatchObject({ data: { role: "member", brandIds: [acorn] } });
  });

  it("never takes a client, no brands, or something it can't read as every brand", () => {
    const refused = { ok: false, field: "brands" };
    expect(parseAccess({ role: "client" }, roles)).toMatchObject(refused);
    expect(parseAccess({ role: "client", scope: "all" }, roles)).toMatchObject(refused);
    expect(parseAccess({ role: "member", scope: "some" }, roles)).toMatchObject(refused);
    expect(parseAccess({ role: "member", scope: "none" }, roles)).toMatchObject(refused);
    expect(parseAccess({ role: "member", scope: "some", brands: ["every"] }, roles)).toMatchObject(
      refused,
    );
    expect(parseAccess({ role: "client", scope: "all", brands: [acorn] }, roles)).toMatchObject({
      data: { brandIds: [acorn] },
    });
    expect(parseAccess({ role: "boss" }, roles)).toMatchObject({ field: "role" });
    expect(parseInvite({ email: "a@example.com", role: "client" }, "owner")).toMatchObject(refused);
  });

  it("gives new scopes only where the host offers them, and brands the workspace has", () => {
    const some = (...brandIds: string[]) => ({ role: "member", brandIds }) as const;
    const client = (...brandIds: string[]) => ({ role: "client", brandIds }) as const;
    const every = { role: "member", brandIds: null } as const;
    const opts = { offered: true, current: null, brands: [acorn, birch] };
    expect(accessRefusal(some(acorn), opts)).toBeNull();
    expect(accessRefusal(client(birch), opts)).toBeNull();
    expect(accessRefusal(some(cedar), opts)).toMatch(/from the list/);

    // Not offered: nobody newly gets one, but there's always a way to every brand or to fewer.
    const off = { ...opts, offered: false };
    expect(accessRefusal(every, off)).toBeNull();
    expect(accessRefusal(some(acorn), off)).toMatch(/isn't available/);
    expect(accessRefusal(some(acorn), { ...off, current: every })).toMatch(/isn't available/);
    const held = { ...off, current: { role: "member", brandIds: [acorn, birch] } as Access };
    expect(accessRefusal(some(acorn), held)).toBeNull();
    expect(accessRefusal(some(acorn, cedar), held)).toMatch(/isn't available/);
    expect(accessRefusal(client(acorn), held)).toMatch(/isn't available/);
    const aClient = { ...off, current: { role: "client", brandIds: [acorn, birch] } as Access };
    expect(accessRefusal(client(acorn), aClient)).toBeNull();
    expect(accessRefusal(some(acorn), aClient)).toBeNull();
  });

  it("lists an archived brand to someone who has it, and unticks it for a new client", () => {
    const given = [{ id: acorn, name: "Acorn" }];
    const had = [
      { id: acorn, name: "Acorn", archived: false },
      { id: cedar, name: "Cedar", archived: true },
    ];
    expect(brandChoices(given, null)).toEqual(given);
    const listed = brandChoices(given, had);
    expect(listed.map((b) => b.id)).toEqual([acorn, cedar]);
    // With no scopes on offer, only what they have.
    expect(brandChoices([], had)).toEqual(had);
    expect(pickedFor("member", [acorn, cedar], listed)).toEqual([acorn, cedar]);
    expect(pickedFor("client", [acorn, cedar], listed)).toEqual([acorn]);
    // Either way the server takes one they have, and no archived one they don't.
    const opts = { offered: true, brands: [acorn] };
    const next = { role: "member", brandIds: [cedar] } as const;
    const current = { role: "member", brandIds: [cedar] } as Access;
    expect(accessRefusal({ ...next, brandIds: [cedar] }, { ...opts, current })).toBeNull();
    expect(accessRefusal({ ...next, brandIds: [cedar] }, { ...opts, current: null })).toMatch(
      /from the list/,
    );
  });

  it("tells someone invited what they'll see, not what every member does", () => {
    expect(roleHelp("member", true)).toBe(ROLE_COPY.member.help);
    expect(roleHelp("member", false)).not.toMatch(/every brand/);
  });

  it("says what narrowing may revoke, and what it did", () => {
    const made = { apiKeys: 1, shareLinks: 2, invitations: 0 };
    expect(accessNarrowing(made)).toMatch(
      /^They made 1 API key and 2 share links\..*A client keeps none\.$/,
    );
    expect(accessNarrowing(undefined)).toBeNull();
    expect(accessEnded(made)).toBe("1 API key and 2 share links they made stopped working.");
    expect(accessEnded({ apiKeys: 0, shareLinks: 0, invitations: 0 })).toBeNull();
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
