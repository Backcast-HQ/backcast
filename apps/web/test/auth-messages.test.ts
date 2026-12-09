import { APIError } from "better-auth/api";
import { describe, expect, it } from "vitest";
import { authErrorMessage, safeNext, signInUrl } from "../lib/auth-messages.ts";

describe("authErrorMessage", () => {
  it("names a wrong email or password without saying which", () => {
    const error = new APIError("UNAUTHORIZED", {
      code: "INVALID_EMAIL_OR_PASSWORD",
      message: "Invalid email or password",
    });
    expect(authErrorMessage(error, "sign-in")).toBe(
      "That email and password don't match an account.",
    );
  });

  it("explains invitation-only sign-up", () => {
    const error = new APIError("FORBIDDEN", { message: "Sign-up is by invitation only" });
    expect(authErrorMessage(error, "sign-up")).toMatch(/^Sign-up is by invitation only\./);
  });

  it("points an existing account at sign-in", () => {
    const error = new APIError("UNPROCESSABLE_ENTITY", {
      code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL",
      message: "User already exists",
    });
    expect(authErrorMessage(error, "sign-up")).toMatch(/Sign in instead/);
  });

  it("falls back without echoing unknown errors", () => {
    expect(authErrorMessage(new Error("connection refused at 10.0.0.1"), "sign-in")).toBe(
      "We couldn't sign you in. Try again in a moment.",
    );
    expect(authErrorMessage("nope", "sign-up")).toBe(
      "We couldn't create your account. Try again in a moment.",
    );
  });
});

describe("safeNext", () => {
  it("keeps paths on this site", () => {
    expect(safeNext("/w/demo/c/1?range=30d")).toBe("/w/demo/c/1?range=30d");
  });

  it("sends anything else home", () => {
    for (const next of [
      undefined,
      ["/a", "/b"],
      "",
      "https://evil.example",
      "//evil.example",
      "/\\evil.example",
      "w/demo",
      "/w\n/demo",
    ]) {
      expect(safeNext(next)).toBe("/");
    }
  });
});

describe("signInUrl", () => {
  it("carries a safe page back, and drops an unsafe one", () => {
    expect(signInUrl("/w/demo?range=30d")).toBe("/sign-in?next=%2Fw%2Fdemo%3Frange%3D30d");
    expect(signInUrl("/")).toBe("/sign-in");
    expect(signInUrl("//evil.example")).toBe("/sign-in");
  });
});
