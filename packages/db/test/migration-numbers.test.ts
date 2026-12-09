import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadMigrations, MIGRATIONS_DIR } from "../src/index.ts";

// Numbers from 9000 up belong to a host workspace's own migrations, which share
// public.schema_migrations with the core's (see the comment in src/migrate.ts).
const HOST_RANGE_START = 9000;

describe("core migration numbers", () => {
  it("stay below the range kept for a host workspace's migrations", () => {
    const numbered = readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^\d+_/.test(d.name))
      .map((d) => d.name);
    expect(numbered.length).toBeGreaterThan(0);
    const tooHigh = numbered.filter((name) => Number(name.split("_")[0]) >= HOST_RANGE_START);
    expect(tooHigh).toEqual([]);
  });

  it("all follow the NNNN_name format the runner loads", () => {
    const numbered = readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^\d/.test(d.name))
      .map((d) => d.name)
      .sort();
    expect(loadMigrations().map((m) => m.id)).toEqual(numbered);
  });
});
