// The first account's setup code (migration 0118): made only while there are no users, kept as a
// hash in one row, matched in any typed form, dead once anyone has an account, and out of the app
// role's reach.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  clearSetupCode,
  generateSetupCode,
  issueSetupCode,
  normalizeSetupCode,
  setupCodeMatches,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const SHAPE = /^([0-9A-HJKMNP-TV-Z]{5}-){4}[0-9A-HJKMNP-TV-Z]{5}$/;

describe("setup code format", () => {
  it("is five groups of five from Crockford's alphabet, different every time", () => {
    const codes = new Set(Array.from({ length: 200 }, generateSetupCode));
    expect(codes.size).toBe(200);
    for (const code of codes) expect(code).toMatch(SHAPE);
  });

  it("reads a code however it's typed, and refuses what can't be one", () => {
    const code = "7K3QX-M2D9P-0A1BC-DEFGH-JKMNP";
    const canonical = "7K3QXM2D9P0A1BCDEFGHJKMNP";
    expect(normalizeSetupCode(code)).toBe(canonical);
    expect(normalizeSetupCode(` ${code.toLowerCase()} `)).toBe(canonical);
    expect(normalizeSetupCode("7K3QX M2D9P 0A1BC DEFGH JKMNP")).toBe(canonical);
    // Look-alikes: O for 0, I and L for 1.
    expect(normalizeSetupCode("7K3QX-M2D9P-OAIBC-DEFGH-JKMNP")).toBe(canonical);
    expect(normalizeSetupCode("7K3QX-M2D9P-0ALBC-DEFGH-JKMNP")).toBe(canonical);
    expect(normalizeSetupCode("")).toBeNull();
    expect(normalizeSetupCode(code.slice(0, -1))).toBeNull();
    expect(normalizeSetupCode(`${code}X`)).toBeNull();
    // U isn't in the alphabet, nor is anything outside it.
    expect(normalizeSetupCode("7K3QX-M2D9P-0A1BC-DEFGH-JKMNU")).toBeNull();
    expect(normalizeSetupCode("7K3QX-M2D9P-0A1BC-DEFGH-JKMN!")).toBeNull();
  });
});

describe.runIf(adminUrl)("setup code", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let system: pg.Pool;
  let admin: pg.Client;

  const stored = async () =>
    (await admin.query<{ code_hash: string }>("select code_hash from setup_code")).rows;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_setup_code");
    system = new pg.Pool({ connectionString: db.systemUrl, max: 2 });
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
  });

  afterAll(async () => {
    await system?.end();
    await admin?.end();
    await db?.drop();
  });

  it("is made only while there are no users, keeps one hash, and a new one replaces it", async () => {
    expect(await setupCodeMatches(system, generateSetupCode())).toBe(false);
    const first = await issueSetupCode(system);
    expect(first).toMatch(SHAPE);
    const rows = await stored();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.code_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await setupCodeMatches(system, first ?? "")).toBe(true);
    expect(await setupCodeMatches(system, (first ?? "").toLowerCase().replaceAll("-", ""))).toBe(
      true,
    );

    const second = await issueSetupCode(system);
    expect(second).not.toBe(first);
    expect(await stored()).toHaveLength(1);
    expect(await setupCodeMatches(system, first ?? "")).toBe(false);
    expect(await setupCodeMatches(system, second ?? "")).toBe(true);
    for (const wrong of ["", "nonsense", generateSetupCode()]) {
      expect(await setupCodeMatches(system, wrong)).toBe(false);
    }
  });

  it("stops working once anyone has an account, and is then deleted, not made again", async () => {
    const code = await issueSetupCode(system);
    // Clearing while there are no users keeps it.
    await clearSetupCode(system);
    expect(await setupCodeMatches(system, code ?? "")).toBe(true);

    const user = randomUUID();
    await admin.query("insert into users (id, email) values ($1, 'first@example.com')", [user]);
    try {
      // Dead the moment the user exists, even before its row goes.
      expect(await stored()).toHaveLength(1);
      expect(await setupCodeMatches(system, code ?? "")).toBe(false);
      await clearSetupCode(system);
      expect(await stored()).toHaveLength(0);
      // Not made again; one left over from before is deleted instead.
      await admin.query(
        "insert into setup_code (code_hash) values (encode(sha256('x'::bytea), 'hex'))",
      );
      expect(await issueSetupCode(system)).toBeNull();
      expect(await stored()).toHaveLength(0);
    } finally {
      await admin.query("delete from users where id = $1", [user]);
    }
  });

  it("is out of the app role's reach", async () => {
    await issueSetupCode(system);
    const app = new pg.Client({ connectionString: db.appUrl });
    await app.connect();
    try {
      await expect(app.query("select * from setup_code")).rejects.toThrow(/permission denied/);
      await expect(issueSetupCode(app)).rejects.toThrow(/permission denied/);
    } finally {
      await app.end();
    }
  });
});
