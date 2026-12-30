// BACKCAST_EMAIL_VERIFICATION reaches createAuth, its link goes out through the core's SMTP sender,
// and the app won't start with it on and no email. createAuth and the sender are mocked here; the
// verification itself is tested against a database in packages/auth.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Send = (message: { to: string; name: string; url: string }) => Promise<void>;
const authConfigs: { emailVerification?: { send: Send; expiresIn?: number; page?: string } }[] = [];
const sendEmail =
  vi.fn<(message: { to: string; subject: string; text: string }) => Promise<void>>();

vi.mock("@backcast/plugins", () => ({ plugins: [] }));
vi.mock("@backcast/auth", () => ({
  createAuth: (config: (typeof authConfigs)[number]) => {
    authConfigs.push(config);
    return { auth: {}, serializeSignUp: vi.fn() };
  },
}));
vi.mock("../lib/email.ts", () => ({ sendEmail, canSendEmail: () => true }));
// The limits count in memory here; lib/rate-limits.ts would use Postgres with DATABASE_SYSTEM_URL.
vi.mock("../lib/rate-limits.ts", async () => {
  const { memoryRateLimiter } = await import("../lib/throttle.ts");
  return { rateLimiter: memoryRateLimiter };
});

const ENV = {
  DATABASE_SYSTEM_URL: "postgres://localhost/none",
  BACKCAST_AUTH_SECRET: "a-test-only-secret-at-least-32-characters",
  BACKCAST_BASE_URL: "http://localhost:3000",
};
const EMAIL = {
  BACKCAST_SMTP_URL: "smtp://e2e:e2e@127.0.0.1:2525",
  BACKCAST_EMAIL_FROM: "Backcast <backcast@example.com>",
};

beforeEach(() => {
  vi.resetModules();
  vi.unstubAllEnvs();
  authConfigs.length = 0;
  sendEmail.mockReset();
  sendEmail.mockResolvedValue(undefined);
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
});

async function verification() {
  const { getAuth } = await import("../lib/auth.ts");
  getAuth();
  return authConfigs[0]?.emailVerification;
}

describe("BACKCAST_EMAIL_VERIFICATION", () => {
  it("leaves auth without verification when unset, even with email set up", async () => {
    for (const [k, v] of Object.entries(EMAIL)) vi.stubEnv(k, v);
    expect(await verification()).toBeUndefined();
  });

  it("turns verification on with a day-long link sent through the SMTP sender", async () => {
    for (const [k, v] of Object.entries(EMAIL)) vi.stubEnv(k, v);
    vi.stubEnv("BACKCAST_EMAIL_VERIFICATION", "on");
    const config = await verification();
    expect(config?.expiresIn).toBe(24 * 60 * 60);
    // The page that asks for the password: a click alone confirms nothing (ADR 0065).
    expect(config?.page).toBe("/confirm-address");
    const url = "http://localhost:3000/api/auth/verify-email?token=t&callbackURL=%2Fsign-in";
    // It doesn't wait for SMTP, so a sign-up that mails takes as long as one that doesn't.
    let release = () => {};
    sendEmail.mockImplementationOnce(() => new Promise<void>((r) => (release = r)));
    await expect(
      config?.send({ to: "sam@example.com", name: "Sam", url }),
    ).resolves.toBeUndefined();
    await vi.waitFor(() => expect(sendEmail).toHaveBeenCalledTimes(1));
    release();
    const sent = sendEmail.mock.calls[0]?.[0];
    expect(sent?.to).toBe("sam@example.com");
    expect(sent?.subject).toBe("Confirm your email address for Backcast");
    expect(sent?.text).toContain(url);
  });

  it("sends one address at most five links an hour, and never fails on a send", async () => {
    for (const [k, v] of Object.entries(EMAIL)) vi.stubEnv(k, v);
    vi.stubEnv("BACKCAST_EMAIL_VERIFICATION", "on");
    const config = await verification();
    const message = { to: "flood@example.com", name: "X", url: "http://localhost:3000/x" };
    for (let i = 0; i < 7; i++) await config?.send(message);
    await vi.waitFor(() => expect(sendEmail).toHaveBeenCalledTimes(5));
    // Another address has its own count.
    await config?.send({ ...message, to: "other@example.com" });
    await vi.waitFor(() => expect(sendEmail).toHaveBeenCalledTimes(6));
    expect(sendEmail).toHaveBeenCalledTimes(6);
    // A failed send is logged, not thrown, so sign-in still says to check email.
    sendEmail.mockRejectedValueOnce(new Error("connection refused"));
    await expect(config?.send({ ...message, to: "third@example.com" })).resolves.toBeUndefined();
  });

  it("stops at the install's hourly limit, whatever the address", async () => {
    for (const [k, v] of Object.entries(EMAIL)) vi.stubEnv(k, v);
    vi.stubEnv("BACKCAST_EMAIL_VERIFICATION", "on");
    vi.stubEnv("BACKCAST_VERIFICATION_EMAILS_PER_HOUR", "3");
    const config = await verification();
    for (let i = 0; i < 5; i++) {
      await config?.send({ to: `n${i}@example.com`, name: "X", url: "http://localhost:3000/x" });
    }
    await vi.waitFor(() => expect(sendEmail).toHaveBeenCalledTimes(3));
    await new Promise((r) => setTimeout(r, 20));
    expect(sendEmail).toHaveBeenCalledTimes(3);
  });

  it("refuses to start with verification on and no email", async () => {
    vi.stubEnv("BACKCAST_EMAIL_VERIFICATION", "on");
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    const exit = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const { register } = await import("../instrumentation.ts");
      await register();
      expect(logged).toHaveBeenCalledWith(
        "BACKCAST_EMAIL_VERIFICATION=on needs email: set BACKCAST_SMTP_URL and BACKCAST_EMAIL_FROM",
      );
      expect(exit).toHaveBeenCalledWith(1);
    } finally {
      exit.mockRestore();
      logged.mockRestore();
    }
  });

  it("starts as before with it unset and no email", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    const exit = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
    try {
      const { register } = await import("../instrumentation.ts");
      await register();
      expect(exit).not.toHaveBeenCalled();
    } finally {
      exit.mockRestore();
    }
  });
});
