import { describe, expect, it } from "vitest";
import { savedLoginDetail } from "../lib/saved-logins.ts";

const login = { status: "ok" as const, updatedAt: "2026-12-14T19:47:00.000Z", connections: 2 };

describe("savedLoginDetail", () => {
  it("tells logins with the same label apart by when, to the minute, and what they serve", () => {
    expect(savedLoginDetail(login, "America/Denver", "en-US")).toBe(
      "Dec 14, 12:47 PM · 2 connections",
    );
    expect(
      savedLoginDetail(
        { ...login, updatedAt: "2026-12-14T19:52:00.000Z", connections: 1 },
        "America/Denver",
        "en-US",
      ),
    ).toBe("Dec 14, 12:52 PM · 1 connection");
  });

  it("asks for a sign-in instead when the login needs one", () => {
    expect(
      savedLoginDetail({ ...login, status: "reauth_required" }, "America/Denver", "en-US"),
    ).toBe("Sign in again below · 2 connections");
  });
});
