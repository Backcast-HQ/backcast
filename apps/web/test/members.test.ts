import { describe, expect, it } from "vitest";
import {
  canChangeRoles,
  canInvite,
  canRemove,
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
