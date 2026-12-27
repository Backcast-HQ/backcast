// The sign-in and sign-up forms fail closed when their attempt limits can't be counted: the attempt
// is refused with a general message, never let through and never told whether the password was
// right. Auth, the request and the limiters are mocked.
import type { RateLimiter } from "@backcast/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

const UNAVAILABLE = "Sign-in is unavailable for a moment. Try again shortly.";
const signInEmail = vi.fn();
const signUpEmail = vi.fn();
const broken = () => Promise.reject(new Error("timeout exceeded when trying to connect"));
let failing: Partial<Record<"hit" | "wait" | "reset", boolean>> = {};
const hits: string[] = [];

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.7" }),
  cookies: async () => ({ has: () => false, delete: vi.fn() }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock("../lib/auth.ts", () => ({
  emailVerificationRequired: () => false,
  getAuth: () => ({ api: { signInEmail } }),
  signUpWithPassword: (body: unknown, headers: Headers) => signUpEmail({ body, headers }),
  signInProviders: () => [],
}));
vi.mock("../lib/rate-limits.ts", () => ({
  rateLimiter: ({ scope }: { scope: string }): RateLimiter => ({
    hit: async (key) => (failing.hit ? broken() : (hits.push(`${scope} ${key}`), 0)),
    wait: async () => (failing.wait ? broken() : 0),
    reset: async () => (failing.reset ? broken() : undefined),
  }),
}));

function form(fields: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

const SIGN_IN = form({ email: "sam@example.com", password: "wrong-password" });

beforeEach(() => {
  failing = {};
  hits.length = 0;
  signInEmail.mockReset();
  signUpEmail.mockReset();
  vi.stubEnv("BACKCAST_TRUSTED_PROXY_HOPS", "1");
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("sign-in limits that can't be counted", () => {
  it("refuses a wrong password generically when its failure can't be counted", async () => {
    const { signIn } = await import("../app/(auth)/actions.ts");
    // Counted, a wrong password says so and counts against the account.
    signInEmail.mockRejectedValue(new Error("Invalid email or password"));
    expect(await signIn({}, SIGN_IN)).not.toMatchObject({ error: UNAVAILABLE });
    expect(hits).toEqual(["auth:client 203.0.113.7", "auth:failed sam@example.com 203.0.113.7"]);
    // The client's count works, then counting the failure breaks while the password is checked.
    signInEmail.mockImplementation(async () => {
      failing.hit = true;
      throw new Error("Invalid email or password");
    });
    expect(await signIn({}, SIGN_IN)).toEqual({ error: UNAVAILABLE, email: "sam@example.com" });
    expect(signInEmail).toHaveBeenCalledTimes(2);
    expect(console.warn).toHaveBeenCalledWith("sign-in limit not counted:", "Error");
  });

  it("refuses the attempt before trying the password when the limits can't be checked", async () => {
    const { signIn } = await import("../app/(auth)/actions.ts");
    failing = { wait: true };
    expect(await signIn({}, SIGN_IN)).toEqual({ error: UNAVAILABLE, email: "sam@example.com" });
    failing = { hit: true };
    expect(await signIn({}, SIGN_IN)).toEqual({ error: UNAVAILABLE, email: "sam@example.com" });
    expect(signInEmail).not.toHaveBeenCalled();
  });

  it("refuses a sign-up before making the account when the limits can't be checked", async () => {
    const { signUp } = await import("../app/(auth)/actions.ts");
    failing = { hit: true };
    const result = await signUp(
      {},
      form({ name: "Sam", email: "sam@example.com", password: "a-long-enough-password" }),
    );
    expect(result).toEqual({ error: UNAVAILABLE, email: "sam@example.com", name: "Sam" });
    expect(signUpEmail).not.toHaveBeenCalled();
  });

  it("still signs in when only the reset after success fails", async () => {
    const { signIn } = await import("../app/(auth)/actions.ts");
    signInEmail.mockResolvedValue({});
    failing = { reset: true };
    await expect(signIn({}, form({ email: "sam@example.com", password: "right" }))).rejects.toThrow(
      "redirect /",
    );
  });
});
