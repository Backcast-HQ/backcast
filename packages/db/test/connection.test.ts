import pg from "pg";
import { describe, expect, it } from "vitest";
import { adminUrl } from "./support.ts";

describe.runIf(adminUrl)("Postgres", () => {
  it("connects and runs Postgres 16 or later", async () => {
    const client = new pg.Client({ connectionString: adminUrl });
    await client.connect();
    try {
      const { rows } = await client.query<{ server_version_num: string }>(
        "SHOW server_version_num",
      );
      expect(Number(rows[0]?.server_version_num)).toBeGreaterThanOrEqual(160000);
    } finally {
      await client.end();
    }
  });
});
