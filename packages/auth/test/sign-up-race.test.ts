// The first-account race: sign-ups that arrive together, through two app processes, against a
// real database. Exactly one becomes the first account.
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
    const attempts = Array.from({ length: 6 }, (_, i) => {
      const p = processes[i % 2];
      if (!p) throw new Error("no auth server");
      return p.serializeSignUp(() =>
        p.auth.api.signUpEmail({
          body: { email: `owner${i}@example.com`, password: PASSWORD, name: `Owner ${i}` },
        }),
      );
    });
    const results = await Promise.allSettled(attempts);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    for (const r of results) {
      if (r.status === "rejected") expect(r.reason).toMatchObject({ status: "FORBIDDEN" });
    }
    const { rows } = await admin.query("select 1 from users");
    expect(rows).toHaveLength(1);
  });

  it("refuses a sign-up that doesn't hold the lock", async () => {
    await admin.query("delete from users");
    const p = processes[0];
    if (!p) throw new Error("no auth server");
    await expect(
      p.auth.api.signUpEmail({
        body: { email: "unlocked@example.com", password: PASSWORD, name: "Unlocked" },
      }),
    ).rejects.toThrow();
    const { rows } = await admin.query("select 1 from users");
    expect(rows).toHaveLength(0);
  });
});
