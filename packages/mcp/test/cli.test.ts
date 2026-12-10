// backcast-mcp as a desktop client starts it: a bad setup ends it with a message on stderr, never
// the key, and nothing on stdout, which carries MCP messages only.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BRIDGE_VERSION } from "../src/bridge.ts";

const CLI = new URL("../src/cli.ts", import.meta.url).pathname;
const ROOT = new URL("../../..", import.meta.url).pathname;
const KEY = "bck_aaaaaaaaaaaaaaaa_thisisnotarealsecretthisisnotarealsecret123";

function run(env: Record<string, string>) {
  const { BACKCAST_URL: _u, BACKCAST_API_KEY: _k, ...rest } = process.env;
  return spawnSync(process.execPath, ["--import", "tsx", CLI], {
    cwd: ROOT,
    env: { ...rest, ...env },
    input: "",
    encoding: "utf8",
    timeout: 30_000,
  });
}

describe("backcast-mcp", () => {
  it("says what's missing and exits", () => {
    const res = run({});
    expect(res.status).toBe(1);
    expect(res.stdout).toBe("");
    expect(res.stderr).toMatch(/Set BACKCAST_URL/);
  });

  it("exits when the host can't be reached, without printing the key", () => {
    // Port 9 on this machine: nothing listens there.
    const res = run({ BACKCAST_URL: "http://127.0.0.1:9", BACKCAST_API_KEY: KEY });
    expect(res.status).toBe(1);
    expect(res.stdout).toBe("");
    expect(res.stderr).toMatch(/couldn't connect to http:\/\/127\.0\.0\.1:9/);
    expect(res.stderr).not.toContain(KEY);
    expect(res.stderr).not.toContain("thisisnotarealsecret");
  });

  it("reports the package's own version", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      version: string;
    };
    expect(BRIDGE_VERSION).toBe(pkg.version);
  });
});
