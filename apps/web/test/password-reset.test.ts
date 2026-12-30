// Asking for a password link, and the emails about signing in (ADR 0065): one answer for every
// address, given before anything is looked up, and limits that can't tell anyone who has an account.
// The links themselves are tested against a database in packages/auth.
import { beforeEach, describe, expect, it, vi } from "vitest";

const request =
  vi.fn<(email: string) => Promise<{ email: string; token: string } | "enough" | null>>();
const withdraw = vi.fn(async (_token: string) => undefined);
const sendEmail =
  vi.fn<(message: { to: string; subject: string; text: string; html?: string }) => Promise<void>>();
/** What was put off until after the answer. */
const afterwards: (() => Promise<void>)[] = [];
const order: string[] = [];

vi.mock("next/server", () => ({
  after: (task: () => Promise<void>) => afterwards.push(task),
}));
vi.mock("../lib/auth.ts", () => ({ passwordResets: () => ({ request, withdraw }) }));
vi.mock("../lib/email.ts", () => ({ sendEmail, canSendEmail: () => true }));
vi.mock("../lib/rate-limits.ts", async () => {
  const { memoryRateLimiter } = await import("../lib/throttle.ts");
  return {
    rateLimiter: (spec: Parameters<typeof memoryRateLimiter>[0] & { scope: string }) => {
      const limiter = memoryRateLimiter(spec);
      const hit = (key: string, now?: number) => {
        order.push(spec.scope);
        return limiter.hit(key, now);
      };
      return { ...limiter, hit };
    },
  };
});

const HAS = "ada@example.com";
const run = async () => {
  for (const task of afterwards.splice(0)) await task();
};

beforeEach(() => {
  vi.resetModules();
  vi.unstubAllEnvs();
  vi.stubEnv("BACKCAST_BASE_URL", "https://app.example.com/");
  vi.stubEnv("BACKCAST_SMTP_URL", "smtp://e2e:e2e@127.0.0.1:2525");
  vi.stubEnv("BACKCAST_EMAIL_FROM", "Backcast <backcast@example.com>");
  request.mockReset();
  withdraw.mockClear();
  request.mockImplementation(async (email) => (email === HAS ? { email, token: "tok" } : null));
  sendEmail.mockReset();
  sendEmail.mockResolvedValue(undefined);
  afterwards.length = 0;
  order.length = 0;
});

const asker = async () => (await import("../lib/password-reset.ts")).askForPasswordReset;

describe("asking for a new password", () => {
  it("answers every address alike, having looked nothing up", async () => {
    const ask = await asker();
    const answers = [];
    for (const address of [HAS, "nobody@example.com"]) {
      order.length = 0;
      answers.push({ answer: await ask(address, "203.0.113.9"), did: [...order] });
      expect(request).not.toHaveBeenCalled();
    }
    expect(answers[0]).toEqual(answers[1]);
    expect(answers[0]?.answer).toEqual({ answer: "asked" });
    await run();
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const sent = sendEmail.mock.calls[0]?.[0];
    expect(sent?.to).toBe(HAS);
    // In the fragment, which no server or referrer sees.
    expect(sent?.text).toContain("https://app.example.com/reset-password#tok");
    expect(sent?.text).toContain("for 30 minutes");
  });

  it("stops a client that asks too often, for any address, and nobody else", async () => {
    const ask = await asker();
    for (let i = 0; i < 20; i++) {
      expect(await ask(i % 2 ? HAS : `junk${i}@example.com`, "198.51.100.1")).toEqual({
        answer: "asked",
      });
    }
    order.length = 0;
    for (const address of [HAS, "nobody@example.com"]) {
      expect(await ask(address, "198.51.100.1")).toEqual({
        answer: "limited",
        seconds: expect.any(Number),
      });
    }
    // It counts against nothing but itself, and so does nobody's asking for an address.
    expect(new Set(order)).toEqual(new Set(["reset:client"]));
    expect(await ask(HAS, "203.0.113.5")).toEqual({ answer: "asked" });
  });

  it("holds nobody back when no proxy says who's asking: an address's links are counted instead", async () => {
    const ask = await asker();
    for (let i = 0; i < 50; i++) expect(await ask(HAS, null)).toEqual({ answer: "asked" });
    expect(order).toEqual([]);
  });

  it("sends nothing when enough that work have been sent, and says nothing of it", async () => {
    request.mockResolvedValue("enough");
    const ask = await asker();
    expect(await ask(HAS, "203.0.113.9")).toEqual({ answer: "asked" });
    await run();
    expect(sendEmail).not.toHaveBeenCalled();
    expect(withdraw).not.toHaveBeenCalled();
  });

  it("takes back a link that couldn't be emailed, so it doesn't count", async () => {
    const ask = await asker();
    sendEmail.mockRejectedValueOnce(new Error("connection refused"));
    await ask(HAS, null);
    await run();
    expect(withdraw).toHaveBeenCalledExactlyOnceWith("tok");
    await ask(HAS, null);
    await run();
    expect(withdraw).toHaveBeenCalledOnce();
  });

  it("counts an address once toward the install, so a few can't use it up, and never says so", async () => {
    request.mockImplementation(async (email) => ({ email, token: "tok" }));
    const ask = await asker();
    for (let i = 0; i < 9; i++) await ask(`known${i % 3}@example.com`, `198.51.100.${i}`);
    for (let i = 0; i < 205; i++) {
      expect(await ask(`n${i}@example.com`, null)).toEqual({ answer: "asked" });
    }
    await run();
    // Nine to the three, who count as three, and the rest of the 200.
    expect(sendEmail).toHaveBeenCalledTimes(9 + 197);
    expect(withdraw).toHaveBeenCalledTimes(8);
    // One that was held back is held back again, and one already counted isn't.
    await ask("n204@example.com", "203.0.113.1");
    await ask("n0@example.com", "203.0.113.1");
    await run();
    expect(sendEmail).toHaveBeenCalledTimes(9 + 198);
  });

  it("answers the same when the email can't be sent, and doesn't throw later", async () => {
    sendEmail.mockRejectedValue(new Error("connection refused"));
    const ask = await asker();
    expect(await ask(HAS, null)).toEqual({ answer: "asked" });
    await expect(run()).resolves.toBeUndefined();
  });

  it("says so when the install has no email, and looks nothing up", async () => {
    vi.stubEnv("BACKCAST_SMTP_URL", "");
    const ask = await asker();
    expect(await ask(HAS, null)).toEqual({ answer: "no_email" });
    expect(afterwards).toHaveLength(0);
  });
});

describe("an address typed in", () => {
  it("is trimmed and lowercase, and never turned into another", async () => {
    const { EmailField } = await import("../lib/email-field.ts");
    expect(EmailField.parse(" Kate@Example.com ")).toBe("kate@example.com");
    // The Kelvin sign lowercases to "k".
    expect(EmailField.safeParse("\u212Aate@example.com").success).toBe(false);
  });
});

describe("telling the owner", () => {
  const user = { id: "u", email: HAS, name: null };

  it("mails what changed, with the way back if it wasn't them", async () => {
    const { tellOwner } = await import("../lib/sign-in-changed.ts");
    tellOwner({ type: "way_added", way: "google", user, headers: null });
    expect(sendEmail).not.toHaveBeenCalled();
    await run();
    const sent = sendEmail.mock.calls[0]?.[0];
    expect(sent).toMatchObject({ to: HAS, subject: "How you sign in to Backcast changed" });
    expect(sent?.text).toContain("You can now sign in to Backcast with Google.");
    expect(sent?.text).toContain("https://app.example.com/forgot-password");
    expect(sent?.html).toContain("https://app.example.com/forgot-password");
  });

  it("says what stopped working with it", async () => {
    const { tellOwner } = await import("../lib/sign-in-changed.ts");
    const change = { way: "password", user, headers: null } as const;
    tellOwner({ ...change, type: "password_changed", removed: ["microsoft"] });
    tellOwner({
      ...change,
      type: "password_reset",
      revoked: { apiKeys: 1, shareLinks: 2, invitations: 0 },
    });
    await run();
    const [changed, reset] = sendEmail.mock.calls.map(([m]) => m.text);
    expect(changed).toContain("Signing in with Microsoft was removed");
    expect(reset).toContain("1 API key and 2 share links it had made stopped working.");
  });

  it("does nothing without email, and never throws", async () => {
    const { tellOwner } = await import("../lib/sign-in-changed.ts");
    vi.stubEnv("BACKCAST_SMTP_URL", "");
    tellOwner({ type: "password_reset", way: "password", user, headers: null });
    await run();
    expect(sendEmail).not.toHaveBeenCalled();
    vi.stubEnv("BACKCAST_SMTP_URL", "smtp://e2e:e2e@127.0.0.1:2525");
    sendEmail.mockRejectedValue(new Error("connection refused"));
    tellOwner({ type: "password_reset", way: "password", user, headers: null });
    await expect(run()).resolves.toBeUndefined();
  });
});
