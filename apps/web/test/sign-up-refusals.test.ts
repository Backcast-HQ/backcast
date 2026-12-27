// The sign-up form answers everyone the sign-up rule refuses alike: the same words with email
// verification on or off, never "check your email", and never anything about whether the address
// has an account. Whichever way the refusal comes (the rule asked before the address is looked up,
// or again under the sign-up lock) reads the same. Auth, the request and the limiters are mocked;
// packages/auth proves against a database that a taken address and a new one get the same refusal.
import { APIError } from "better-auth/api";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SIGN_UP_NEEDS_INVITATION } from "../lib/auth-messages.ts";

const signUpWithPassword = vi.fn();
let verify = false;

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ has: () => false, delete: vi.fn() }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock("../lib/auth.ts", () => ({
  emailVerificationRequired: () => verify,
  getAuth: () => ({ api: {} }),
  signUpWithPassword,
  signInProviders: () => [],
}));
vi.mock("../lib/rate-limits.ts", () => ({
  rateLimiter: () => ({ hit: async () => 0, wait: async () => 0, reset: async () => undefined }),
}));

const message = "Sign-up is by invitation only";
const REFUSALS = [
  // Asked before the address is looked up (signUpWithPassword), verification on or off.
  new APIError("FORBIDDEN", { code: "SIGN_UP_NOT_ALLOWED", message }),
  // Asked again under the lock, after a setup code was spent or an invitation accepted meanwhile.
  new APIError("FORBIDDEN", { message }),
  new APIError("UNPROCESSABLE_ENTITY", { code: "SIGN_UP_NOT_ALLOWED", message }),
];

function form(email: string): FormData {
  const f = new FormData();
  f.set("name", "Sam");
  f.set("email", email);
  f.set("password", "a-long-enough-password");
  return f;
}

beforeEach(() => {
  signUpWithPassword.mockReset();
});

describe("a refused sign-up", () => {
  it("reads the same with verification on or off, and points at sign-in", async () => {
    const { signUp } = await import("../app/(auth)/actions.ts");
    const answers = [];
    for (const on of [false, true]) {
      verify = on;
      for (const refusal of REFUSALS) {
        for (const email of ["owner@example.com", "nobody@example.com"]) {
          signUpWithPassword.mockRejectedValueOnce(refusal);
          const { email: echoed, ...answer } = await signUp({}, form(email));
          expect(echoed).toBe(email);
          answers.push(answer);
        }
      }
    }
    expect(answers).toHaveLength(12);
    for (const answer of answers)
      expect(answer).toEqual({ error: SIGN_UP_NEEDS_INVITATION, name: "Sam" });
    expect(SIGN_UP_NEEDS_INVITATION).toMatch(/sign in/);
  });

  it("brings the invitation's token from `next` to the rule, and nothing without one", async () => {
    const { signUp } = await import("../app/(auth)/actions.ts");
    verify = false;
    const token = "a".repeat(43);
    signUpWithPassword.mockResolvedValue(undefined);
    const invited = form("new@example.com");
    invited.set("next", `/invite/${token}`);
    await expect(signUp({}, invited)).rejects.toThrow(`redirect /invite/${token}`);
    await expect(signUp({}, form("new@example.com"))).rejects.toThrow("redirect /");
    expect(signUpWithPassword.mock.calls.map((call) => call[2])).toEqual([
      { invitationToken: token },
      {},
    ]);
  });
});
