import { APIError } from "better-auth/api";
import { describe, expect, it } from "vitest";
import { authErrorMessage, safeNext, signInUrl, signUpRefused } from "../lib/auth-messages.ts";

describe("authErrorMessage", () => {
  it("names a wrong email or password without saying which", () => {
    const error = new APIError("UNAUTHORIZED", {
      code: "INVALID_EMAIL_OR_PASSWORD",
      message: "Invalid email or password",
    });
    expect(authErrorMessage(error, "sign-in")).toMatch(
      /^That email and password don't match an account\. If you've signed in here another way/,
    );
  });

  it("explains invitation-only sign-up", () => {
    const error = new APIError("FORBIDDEN", { message: "Sign-up is by invitation only" });
    expect(authErrorMessage(error, "sign-up")).toMatch(/^Sign-up needs an invitation link\./);
  });

  it("tells the sign-up rule's refusals from every other failure", () => {
    expect(signUpRefused(new APIError("FORBIDDEN", { message: "x" }))).toBe(true);
    expect(
      signUpRefused(
        new APIError("UNPROCESSABLE_ENTITY", { code: "SIGN_UP_NOT_ALLOWED", message: "x" }),
      ),
    ).toBe(true);
    expect(
      signUpRefused(
        new APIError("UNPROCESSABLE_ENTITY", { code: "USER_ALREADY_EXISTS", message: "x" }),
      ),
    ).toBe(false);
    expect(signUpRefused(new Error("connection refused"))).toBe(false);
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
    expect(safeNext("/w/demo/b/1?range=30d")).toBe("/w/demo/b/1?range=30d");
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

  it("keeps a page on a workspace's host, with workspace subdomains only", () => {
    const on = {
      BACKCAST_BASE_URL: "https://app.example.com",
      BACKCAST_WORKSPACE_DOMAIN: "example.com",
    };
    const off = { BACKCAST_BASE_URL: "https://app.example.com" };
    expect(safeNext("https://acme.example.com/b/1?x=1", on)).toBe(
      "https://acme.example.com/b/1?x=1",
    );
    expect(safeNext("https://app.example.com/?all", on)).toBe("https://app.example.com/?all");
    expect(safeNext("https://acme.example.com/b/1", off)).toBe("/");
    expect(safeNext("/w/demo", on)).toBe("/w/demo");
    for (const next of [
      "https://evil.example/",
      "https://acme.example.com.evil.example/",
      "http://acme.example.com/",
      "https://a.b.example.com/",
      "https://user:pw@acme.example.com/",
      "https://acme.example.com/\nx",
      "https://acme.example.com/\\x",
      "javascript:alert(1)",
    ]) {
      expect(safeNext(next, on), next).toBe("/");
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
