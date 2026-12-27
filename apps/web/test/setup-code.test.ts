// The first account's setup code in the web app: the sign-up action passes it to the sign-up rule
// and counts the attempt like any other, a refusal says only that the code didn't work, and the
// startup banner prints a code straight to stdout. Auth, the request and the limiters are mocked;
// the rule itself is tested against a database in packages/auth.
import { APIError } from "better-auth/api";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as AuthModule from "../lib/auth.ts";

const signUpEmail = vi.fn();
const newSetupCode = vi.fn<() => Promise<string | null>>();
const contexts: unknown[] = [];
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
  getAuth: () => ({ api: {} }),
  signUpWithPassword: (body: unknown, headers: Headers, ctx: unknown) => {
    contexts.push(ctx);
    return signUpEmail({ body, headers });
  },
  signInProviders: () => [],
}));
// Only the real lib/auth.ts (imported as actual, for the banner) reaches this.
vi.mock("@backcast/plugins", () => ({ plugins: [] }));
vi.mock("@backcast/auth", () => ({
  createAuth: () => ({ auth: {}, serializeSignUp: vi.fn(), newSetupCode }),
}));
vi.mock("../lib/rate-limits.ts", () => ({
  rateLimiter: ({ scope }: { scope: string }) => ({
    hit: async (key: string) => (hits.push(`${scope} ${key}`), 0),
    wait: async () => 0,
    reset: async () => undefined,
  }),
}));

const CODE = "7K3QX-M2D9P-0A1BC-DEFGH-JKMNP";
const PERSON = { name: "Sam", email: "sam@example.com", password: "a-long-enough-password" };

function form(fields: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

beforeEach(() => {
  signUpEmail.mockReset();
  contexts.length = 0;
  hits.length = 0;
  vi.stubEnv("BACKCAST_TRUSTED_PROXY_HOPS", "1");
});

describe("sign-up with a setup code", () => {
  it("passes the code to the sign-up rule, counted like any other attempt", async () => {
    const { signUp } = await import("../app/(auth)/actions.ts");
    signUpEmail.mockResolvedValue({});
    await expect(signUp({}, form({ ...PERSON, setupCode: ` ${CODE} ` }))).rejects.toThrow(
      "redirect /",
    );
    expect(contexts).toEqual([{ setupCode: CODE }]);
    expect(hits).toEqual(["auth:client 203.0.113.7"]);
  });

  it("asks for the code when the form had the field and it was left empty", async () => {
    const { signUp } = await import("../app/(auth)/actions.ts");
    const result = await signUp({}, form({ ...PERSON, setupCode: "  " }));
    expect(result).toMatchObject({ field: "setupCode", email: PERSON.email, name: PERSON.name });
    expect(result.error).toMatch(/^Enter the setup code\./);
    expect(signUpEmail).not.toHaveBeenCalled();
  });

  it("says only that the code didn't work when the rule refuses, however it refuses", async () => {
    const { signUp } = await import("../app/(auth)/actions.ts");
    const { SETUP_CODE_WRONG } = await import("../lib/auth-messages.ts");
    for (const refusal of [
      new APIError("FORBIDDEN", { message: "Sign-up is by invitation only" }),
      new APIError("UNPROCESSABLE_ENTITY", {
        code: "SIGN_UP_NOT_ALLOWED",
        message: "Sign-up is by invitation only",
      }),
    ]) {
      signUpEmail.mockRejectedValueOnce(refusal);
      expect(await signUp({}, form({ ...PERSON, setupCode: CODE }))).toEqual({
        error: SETUP_CODE_WRONG,
        field: "setupCode",
        email: PERSON.email,
        name: PERSON.name,
      });
    }
    // Any other failure says what it always did.
    signUpEmail.mockRejectedValueOnce(new Error("connection refused"));
    expect(await signUp({}, form({ ...PERSON, setupCode: CODE }))).toMatchObject({
      error: "We couldn't create your account. Try again in a moment.",
    });
  });

  it("without the field, a refusal is the invitation-only one, and no code is passed", async () => {
    const { signUp } = await import("../app/(auth)/actions.ts");
    signUpEmail.mockRejectedValueOnce(
      new APIError("FORBIDDEN", { message: "Sign-up is by invitation only" }),
    );
    const result = await signUp({}, form(PERSON));
    expect(result.error).toMatch(/^Sign-up needs an invitation link\./);
    expect(contexts).toEqual([{}]);
  });
});

describe("setup code banner", () => {
  const actual = () => vi.importActual<typeof AuthModule>("../lib/auth.ts");

  it("prints the code once, on lines the quick start's log already uses", async () => {
    const { setupCodeBanner } = await actual();
    const banner = setupCodeBanner(CODE);
    expect(banner.split(CODE)).toHaveLength(2);
    for (const line of banner.split("\n").filter(Boolean)) expect(line).toMatch(/^backcast:/);
    expect(banner).toMatch(/Restarting the web app\s+backcast: prints a new one/);
  });

  it("writes a new code at startup, nothing once there are accounts, and never fails startup", async () => {
    vi.stubEnv("DATABASE_SYSTEM_URL", "postgres://localhost/none");
    vi.stubEnv("BACKCAST_AUTH_SECRET", "a-test-only-secret-at-least-32-characters");
    vi.stubEnv("BACKCAST_BASE_URL", "http://localhost:3000");
    const { announceSetupCode, setupCodeBanner } = await actual();
    const written: string[] = [];
    const write = (text: string) => void written.push(text);
    newSetupCode.mockResolvedValueOnce(CODE);
    await announceSetupCode(write);
    expect(written).toEqual([setupCodeBanner(CODE)]);
    newSetupCode.mockResolvedValueOnce(null);
    await announceSetupCode(write);
    expect(written).toHaveLength(1);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    newSetupCode.mockRejectedValueOnce(new Error("connect ECONNREFUSED"));
    await announceSetupCode(write);
    expect(written).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^No setup code/), "Error");
  });
});
