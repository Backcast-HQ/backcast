// The check in lib/request-target.ts compares with the address Next records of itself, under a
// private name, and does nothing without it. So this starts the installed Next, for real, and fails
// if an upgrade stops recording it or gives the proxy a URL that no longer matches it: either would
// turn the check off, or turn real requests away, without a word.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { targetAgrees } from "../lib/request-target.ts";

// Starts Next on the app in the working directory, asks it for a page as a browser would for
// acme.example.com, and prints its own address and the URL its proxy saw.
const SCRIPT = `
const { createRequire } = require("node:module");
const http = require("node:http");
const from = createRequire(process.argv[1]);
const { startServer } = from("next/dist/server/lib/start-server");
startServer({ dir: process.cwd(), port: 0, hostname: process.argv[2], isDev: true, allowRetry: false })
  .then(() => {
    const own = process.env.__NEXT_PRIVATE_ORIGIN;
    const { port } = new URL(own ?? "http://x:" + process.env.PORT);
    http.get({ host: "localhost", port, path: "/health", headers: { host: "acme.example.com" } }, (res) => {
      console.log("SEEN " + JSON.stringify({ own, url: res.headers["x-seen"] }));
      process.exit(0);
    }).on("error", (error) => { console.error(error); process.exit(1); });
  });
`;

describe("the address Next records of itself", () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "backcast-next-"));
    mkdirSync(join(dir, "pages"));
    writeFileSync(join(dir, "pages/index.js"), "export default () => null;");
    writeFileSync(
      join(dir, "proxy.js"),
      `export const proxy = (r) => new Response("", { headers: { "x-seen": r.url } });`,
    );
    writeFileSync(join(dir, "next.config.js"), "module.exports = { agentRules: false };");
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  // As the Docker image binds it, and as `next dev` does.
  it.each(["0.0.0.0", "localhost"])(
    "is set, and is where an ordinary request is, bound to %s",
    async (hostname) => {
      const { stdout } = await promisify(execFile)(
        process.execPath,
        ["-e", SCRIPT, join(import.meta.dirname, "../package.json"), hostname],
        {
          cwd: dir,
          env: { ...process.env, NODE_ENV: "development", NEXT_TELEMETRY_DISABLED: "1" },
        },
      );
      const seen = JSON.parse(/SEEN (.*)/.exec(stdout)?.[1] ?? "{}") as {
        own?: string;
        url?: string;
      };
      expect(seen.own, "Next no longer sets __NEXT_PRIVATE_ORIGIN").toMatch(/^http:\/\/[^/]+:\d+$/);
      const env = { __NEXT_PRIVATE_ORIGIN: seen.own };
      // Not the Host header's name, which would hide a change in the other.
      expect(new URL(seen.url ?? "").hostname).not.toBe("acme.example.com");
      expect(targetAgrees(new URL(seen.url ?? ""), "acme.example.com", env)).toBe(true);
      expect(targetAgrees(new URL("http://evil.example/"), "acme.example.com", env)).toBe(false);
    },
    60_000,
  );

  it("is what the check rests on: with none, it lets everything by", () => {
    expect(targetAgrees(new URL("http://evil.example/"), "acme.example.com", {})).toBe(true);
  });
});
