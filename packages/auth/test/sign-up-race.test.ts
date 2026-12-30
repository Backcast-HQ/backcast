// The first-account race: sign-ups that arrive together, through two app processes, against a
// real database. Exactly one becomes the first account, though every one brings the setup code.
import { randomBytes } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { createAuth } from "../src/index.ts";

const PASSWORD = "correct horse battery staple";

describe.runIf(adminUrl)("first sign-up", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  let processes: ReturnType<typeof createAuth>[] = [];

  beforeAll(async () => {
    db = await migratedDatabase("backcast_signup_race");
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    // Two auth servers on one database stand for two web processes.
    const secret = randomBytes(32).toString("hex");
    processes = [0, 1].map(() =>
      createAuth({ systemDatabaseUrl: db.systemUrl, secret, baseURL: "http://localhost:3000" }),
    );
  });

  afterAll(async () => {
    await Promise.all(processes.map((p) => p.close()));
    await admin?.end();
    await db?.drop();
  });

  it("lets exactly one of several simultaneous first sign-ups through", async () => {
    const setupCode = await processes[0]?.newSetupCode();
    if (!setupCode) throw new Error("no setup code while the install has no users");
    const attempts = Array.from({ length: 6 }, (_, i) => {
      const p = processes[i % 2];
      if (!p) throw new Error("no auth server");
      return p.serializeSignUp(
        () =>
          p.auth.api.signUpEmail({
            body: { email: `owner${i}@example.com`, password: PASSWORD, name: `Owner ${i}` },
          }),
        { setupCode },
      );
    });
    const results = await Promise.allSettled(attempts);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    for (const r of results) {
      if (r.status === "rejected") expect(r.reason).toMatchObject({ status: "FORBIDDEN" });
    }
    const { rows } = await admin.query("select 1 from users");
    expect(rows).toHaveLength(1);
    // The winner spent the code.
    const { rows: codes } = await admin.query("select 1 from setup_code");
    expect(codes).toHaveLength(0);
  });

  it("makes the user and the password together, so nobody sees one without the other", async () => {
    // Whose an account is (ADR 0064, 0065) is told by its ways in: one half made would look like nobody's.
    await admin.query("delete from users");
    const p = processes[0];
    if (!p) throw new Error("no auth server");
    const setupCode = await p.newSetupCode();
    const held = new pg.Client({ connectionString: db.url });
    await held.connect();
    try {
      // The password can't be written until this lets go.
      await held.query("begin");
      await held.query("lock table accounts in share mode");
      const body = { name: "Ada", email: "ada@example.com", password: PASSWORD };
      const signUp = p.signUpWithPassword(body, new Headers(), { setupCode: setupCode ?? "" });
      for (;;) {
        const { rowCount } = await admin.query(
          `select 1 from pg_stat_activity where datname = current_database()
             and wait_event_type = 'Lock' and query ilike '%accounts%'`,
        );
        if (rowCount) break;
        await new Promise((r) => setTimeout(r, 20));
      }
      expect((await admin.query("select 1 from users")).rowCount).toBe(0);
      await held.query("commit");
      await signUp;
      expect((await admin.query("select 1 from users")).rowCount).toBe(1);
      expect((await admin.query("select 1 from accounts")).rowCount).toBe(1);
    } finally {
      await held.end();
    }
  });

  it("refuses a sign-up that doesn't hold the lock", async () => {
    await admin.query("delete from users");
    const p = processes[0];
    if (!p) throw new Error("no auth server");
    await p.newSetupCode();
    await expect(
      p.auth.api.signUpEmail({
        body: { email: "unlocked@example.com", password: PASSWORD, name: "Unlocked" },
      }),
    ).rejects.toThrow();
    const { rows } = await admin.query("select 1 from users");
    expect(rows).toHaveLength(0);
  });

  it("asks for no setup code when the install sets its own sign-up rule", async () => {
    await admin.query("delete from users");
    await admin.query("delete from setup_code");
    const custom = createAuth({
      systemDatabaseUrl: db.systemUrl,
      secret: randomBytes(32).toString("hex"),
      baseURL: "http://localhost:3000",
      allowSignUp: async () => true,
    });
    try {
      expect(await custom.setupCodeRequired()).toBe(false);
      expect(await custom.newSetupCode()).toBeNull();
      const { rows: codes } = await admin.query("select 1 from setup_code");
      expect(codes).toHaveLength(0);
      await custom.serializeSignUp(() =>
        custom.auth.api.signUpEmail({
          body: { email: "hosted@example.com", password: PASSWORD, name: "Hosted" },
        }),
      );
      const { rows } = await admin.query("select 1 from users");
      expect(rows).toHaveLength(1);
    } finally {
      await custom.close();
    }
  });
});
