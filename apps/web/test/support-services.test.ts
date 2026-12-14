// A host's staff resending a verification or an invitation email (CoreServices.support): the same
// email the app sends, within the same hourly limits, with no signed-in session.
import type * as Db from "@backcast/db";
import type * as Auth from "@backcast/auth";
import type * as Email from "@backcast/core/email";
import type { EmailMessage } from "@backcast/core/email";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const sent: EmailMessage[] = [];
let failSend: Error | null = null;
let emailOn = true;
let failDb: Error | null = null;

vi.mock("server-only", () => ({}));
vi.mock("@backcast/plugins", () => ({ plugins: [] }));
vi.mock("@backcast/core/email", async (importActual) => {
  const actual = await importActual<typeof Email>();
  return {
    ...actual,
    canSendEmail: () => emailOn,
    sendEmail: async (message: EmailMessage) => {
      if (failSend) throw failSend;
      sent.push(message);
    },
  };
});

// The limits count in this process's memory, fresh for each test (resetModules): the same limits
// the app keeps in Postgres or a host's limiter.
vi.mock("../lib/rate-limits.ts", async () => {
  const { memoryRateLimiter } = await import("../lib/throttle.ts");
  return { rateLimiter: memoryRateLimiter };
});

// Accounts waiting to confirm their address, by id, as the auth server's verificationLink finds them.
const unverified = new Map<string, string>();
vi.mock("@backcast/auth", async (importActual) => ({
  ...(await importActual<typeof Auth>()),
  createAuth: () => ({
    auth: {},
    serializeSignUp: <T>(fn: () => Promise<T>) => fn(),
    verificationLink: async (userId: string, callbackURL: string) => {
      const email = unverified.get(userId);
      return email
        ? {
            email,
            name: "",
            url: `https://b.example.com/api/auth/verify-email?token=t-${userId}&callbackURL=${encodeURIComponent(callbackURL)}`,
          }
        : null;
    },
    close: async () => undefined,
  }),
}));

// One workspace's invitations, and every workspace's emailed count, as the database keeps them.
interface Invite {
  id: string;
  workspaceId: string;
  email: string;
  token: string;
  emailedAt: Date | null;
  open: boolean;
}
const invites: Invite[] = [];
let otherWorkspacesEmailed = 0;
vi.mock("../lib/db.ts", () => ({
  getDb: () => ({
    tenant: { withWorkspace: async (id: string, fn: (tx: unknown) => unknown) => fn({ id }) },
  }),
  getSystemDb: () => ({
    invitationsSince: async () => ({
      all: otherWorkspacesEmailed + invites.filter((i) => i.emailedAt).length,
      byUser: 0,
    }),
  }),
}));
vi.mock("@backcast/db", async (importActual) => {
  const actual = await importActual<typeof Db>();
  const mine = (tx: unknown, id: string) =>
    invites.find((i) => i.id === id && i.workspaceId === (tx as { id: string }).id && i.open);
  return {
    ...actual,
    openInvitation: async (tx: unknown, id: string) => {
      const found = mine(tx, id);
      return found
        ? {
            id,
            email: found.email,
            role: "member",
            workspaceName: "Acme",
            workspaceSlug: "acme",
            inviterName: "Olive",
          }
        : null;
    },
    invitationsSince: async (tx: unknown) =>
      invites.filter((i) => i.workspaceId === (tx as { id: string }).id && i.emailedAt).length,
    // As the database does: the old one revoked, a new one in its place, counted as emailed.
    reissueInvitation: async (tx: unknown, id: string, now: Date) => {
      if (failDb) throw failDb;
      const found = mine(tx, id);
      if (!found) return null;
      found.open = false;
      const fresh = {
        ...found,
        id: `${found.id.slice(0, -4)}9${String(invites.length).padStart(3, "0")}`,
        token: `new-${found.token}`,
        emailedAt: now,
        open: true,
      };
      invites.push(fresh);
      return {
        id: fresh.id,
        token: fresh.token,
        expiresAt: new Date(now.getTime() + 7 * 86_400_000),
      };
    },
    setInvitationEmailed: async (_tx: unknown, id: string, at: { at: Date } | null) => {
      const found = invites.find((i) => i.id === id);
      if (found) found.emailedAt = at?.at ?? null;
    },
  };
});

const WS = "11111111-1111-4111-8111-111111111111";
const OTHER_WS = "22222222-2222-4222-8222-222222222222";
const uuid = (n: number) => `33333333-3333-4333-8333-${String(n).padStart(12, "0")}`;

/** Everything logged while `run` runs: the logger writes JSON lines to stdout. */
async function logged(run: () => Promise<unknown>): Promise<string> {
  const lines: string[] = [];
  const write = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    lines.push(String(chunk));
    return true;
  });
  const warn = vi.spyOn(console, "warn").mockImplementation((...args) => {
    lines.push(args.map(String).join(" "));
  });
  try {
    await run();
  } finally {
    write.mockRestore();
    warn.mockRestore();
  }
  return lines.join("\n");
}

async function support() {
  return import("../lib/support-services.ts");
}

// The auth server's first load is slow; warm it once, so no test runs into its timeout.
beforeAll(async () => {
  await import("../lib/support-services.ts");
}, 60_000);

beforeEach(() => {
  vi.resetModules();
  vi.unstubAllEnvs();
  vi.stubEnv("DATABASE_SYSTEM_URL", "postgres://unused@localhost:1/none");
  vi.stubEnv("BACKCAST_AUTH_SECRET", "x".repeat(32));
  vi.stubEnv("BACKCAST_BASE_URL", "https://b.example.com");
  vi.stubEnv("BACKCAST_WORKSPACE_DOMAIN", "");
  vi.stubEnv("BACKCAST_EMAIL_VERIFICATION", "on");
  vi.stubEnv("BACKCAST_SMTP_URL", "smtp://u:p@mail.example.com:587");
  vi.stubEnv("BACKCAST_EMAIL_FROM", "Backcast <b@example.com>");
  sent.length = 0;
  failSend = null;
  emailOn = true;
  failDb = null;
  unverified.clear();
  invites.length = 0;
  otherWorkspacesEmailed = 0;
});

describe("resendVerification", () => {
  it("mails the same confirmation email sign-in sends, landing on sign-in", async () => {
    unverified.set(uuid(1), "wait@example.com");
    expect(await (await support()).resendVerification(uuid(1))).toBe("sent");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe("wait@example.com");
    expect(sent[0]?.subject).toMatch(/confirm/i);
    expect(sent[0]?.text).toContain(
      `https://b.example.com/api/auth/verify-email?token=t-${uuid(1)}&callbackURL=%2Fsign-in%3Fconfirmed%3D1`,
    );
  });

  it("holds to the limit per address: five an hour", async () => {
    unverified.set(uuid(1), "wait@example.com");
    const { resendVerification } = await support();
    const outcomes = [];
    for (let i = 0; i < 6; i++) outcomes.push(await resendVerification(uuid(1)));
    expect(outcomes).toEqual(["sent", "sent", "sent", "sent", "sent", "limited"]);
    expect(sent).toHaveLength(5);
  });

  it("holds to the install's limit across addresses", async () => {
    vi.stubEnv("BACKCAST_VERIFICATION_EMAILS_PER_HOUR", "2");
    for (const n of [1, 2, 3]) unverified.set(uuid(n), `p${n}@example.com`);
    const { resendVerification } = await support();
    expect(await resendVerification(uuid(1))).toBe("sent");
    expect(await resendVerification(uuid(2))).toBe("sent");
    expect(await resendVerification(uuid(3))).toBe("limited");
    expect(sent.map((m) => m.to)).toEqual(["p1@example.com", "p2@example.com"]);
  });

  it("sends nothing for a confirmed or unknown account, a bad id, or with verification off", async () => {
    const { resendVerification } = await support();
    expect(await resendVerification(uuid(9))).toBe("not_needed");
    expect(await resendVerification("not-an-id")).toBe("not_needed");
    vi.stubEnv("BACKCAST_EMAIL_VERIFICATION", "off");
    unverified.set(uuid(1), "wait@example.com");
    expect(await resendVerification(uuid(1))).toBe("off");
    expect(sent).toEqual([]);
  });

  it("answers failed, logging only the error's class, when sending fails", async () => {
    unverified.set(uuid(1), "wait@example.com");
    failSend = Object.assign(
      new Error(`smtp refused https://b.example.com/api/auth/verify-email?token=t-${uuid(1)}`),
      {
        code: "EAUTH",
      },
    );
    let result: unknown;
    const output = await logged(async () => {
      result = await (await support()).resendVerification(uuid(1));
    });
    expect(result).toBe("failed");
    expect(output).toContain("verification email failed");
    expect(output).not.toContain(`t-${uuid(1)}`);
    expect(output).not.toContain("wait@example.com");
  });
});

describe("resendInvitation", () => {
  const invite = (n: number, workspaceId = WS, emailedAt: Date | null = null): Invite => {
    const i = {
      id: uuid(n),
      workspaceId,
      email: `i${n}@example.com`,
      token: `tok${n}`,
      emailedAt,
      open: true,
    };
    invites.push(i);
    return i;
  };

  it("mails the invitation email inviting sends, with a new link on the install's host", async () => {
    const i = invite(1);
    const result = await (await support()).resendInvitation(WS, i.id);
    // Replaced by a new invitation, whose id comes back to name next time.
    expect(result).toEqual({ outcome: "sent", invitationId: invites.at(-1)?.id });
    expect(result.invitationId).not.toBe(i.id);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe("i1@example.com");
    expect(sent[0]?.subject).toBe("Olive invited you to Acme on Backcast");
    expect(sent[0]?.text).toContain("https://b.example.com/invite/new-tok1");
    // Replaced by a new invitation, counted as emailed.
    expect(i.open).toBe(false);
    expect(invites.at(-1)?.emailedAt).not.toBeNull();
  });

  it("puts the link on the workspace's own host with workspace subdomains", async () => {
    vi.stubEnv("BACKCAST_BASE_URL", "https://app.example.com");
    vi.stubEnv("BACKCAST_WORKSPACE_DOMAIN", "example.com");
    const i = invite(1);
    expect((await (await support()).resendInvitation(WS, i.id)).outcome).toBe("sent");
    expect(sent[0]?.text).toContain("https://acme.example.com/invite/new-tok1");
  });

  it("holds to the workspace's cap, changing nothing past it", async () => {
    const hourAgo = new Date(Date.now() - 30 * 60_000);
    for (let n = 1; n <= 20; n++) invite(n, WS, hourAgo);
    const last = invite(21);
    expect(await (await support()).resendInvitation(WS, last.id)).toEqual({
      outcome: "limited",
      invitationId: last.id,
    });
    expect(last).toMatchObject({ token: "tok21", emailedAt: null });
    expect(sent).toEqual([]);
  });

  it("holds to the install's cap", async () => {
    vi.stubEnv("BACKCAST_INVITE_EMAILS_PER_HOUR", "3");
    otherWorkspacesEmailed = 3;
    const i = invite(1);
    expect((await (await support()).resendInvitation(WS, i.id)).outcome).toBe("limited");
    expect(i.token).toBe("tok1");
    expect(sent).toEqual([]);
  });

  it("finds only an open invitation in the workspace it names", async () => {
    const elsewhere = invite(1, OTHER_WS);
    const closed = invite(2);
    closed.open = false;
    const { resendInvitation } = await support();
    expect(await resendInvitation(WS, elsewhere.id)).toEqual({
      outcome: "not_needed",
      invitationId: null,
    });
    expect(await resendInvitation(WS, closed.id)).toEqual({
      outcome: "not_needed",
      invitationId: null,
    });
    expect(await resendInvitation(WS, uuid(99))).toEqual({
      outcome: "not_needed",
      invitationId: null,
    });
    expect((await resendInvitation("not-an-id", elsewhere.id)).outcome).toBe("not_needed");
    expect(elsewhere.token).toBe("tok1");
    expect(sent).toEqual([]);
  });

  it("sends nothing without email", async () => {
    emailOn = false;
    const i = invite(1);
    expect(await (await support()).resendInvitation(WS, i.id)).toEqual({
      outcome: "off",
      invitationId: i.id,
    });
    expect(i.token).toBe("tok1");
  });

  it("counts every resend, of the same invitation too: twenty an hour per workspace", async () => {
    let id = invite(1).id;
    const { resendInvitation } = await support();
    const outcomes = [];
    for (let n = 0; n < 21; n++) {
      const result = await resendInvitation(WS, id);
      outcomes.push(result.outcome);
      id = result.invitationId ?? id;
    }
    expect(outcomes.filter((o) => o === "sent")).toHaveLength(20);
    expect(outcomes.at(-1)).toBe("limited");
    expect(sent).toHaveLength(20);
  });

  it("gives the new invitation's slot back when sending surely didn't happen", async () => {
    const i = invite(1);
    failSend = Object.assign(
      new Error("refused, with https://b.example.com/invite/new-tok1 in it"),
      {
        code: "EAUTH",
      },
    );
    let result: unknown;
    const output = await logged(async () => {
      result = await (await support()).resendInvitation(WS, i.id);
    });
    expect(result).toEqual({ outcome: "failed", invitationId: invites.at(-1)?.id });
    expect(output).toContain("invitation email failed");
    expect(output).not.toContain("new-tok1");
    expect(invites.at(-1)?.emailedAt).toBeNull();
    // The old link stopped working: the invitation was replaced before the send.
    expect(i.open).toBe(false);
  });

  it("answers failed, without the error's message, when the database fails", async () => {
    const i = invite(1);
    failDb = new Error("connection refused to postgres://user:secret@db");
    let result: unknown;
    const output = await logged(async () => {
      result = await (await support()).resendInvitation(WS, i.id);
    });
    // Rolled back: the invitation given is still the open one.
    expect(result).toEqual({ outcome: "failed", invitationId: i.id });
    expect(output).not.toContain("secret");
    expect(sent).toEqual([]);
  });
});
