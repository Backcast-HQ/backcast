import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import nextConfig, { tracingRoot } from "../next.config";

const appDir = resolve(fileURLToPath(new URL("..", import.meta.url)));
const repoRoot = resolve(appDir, "../..");

describe("tracingRoot", () => {
  it("defaults to the repo root, spelled as before the setting existed", () => {
    const before = fileURLToPath(new URL("../../..", import.meta.url));
    expect(tracingRoot(undefined)).toBe(before);
    expect(tracingRoot("")).toBe(before);
    expect(tracingRoot("  ")).toBe(before);
    expect(resolve(before)).toBe(repoRoot);
  });

  it("uses an absolute value as is", () => {
    expect(tracingRoot("/elsewhere")).toBe("/elsewhere");
    expect(tracingRoot("/elsewhere/")).toBe("/elsewhere");
  });

  it("resolves a relative value against apps/web, not the working directory", () => {
    expect(tracingRoot(".")).toBe(appDir);
    expect(tracingRoot("../../..")).toBe(resolve(repoRoot, ".."));
    expect(tracingRoot("../../..", "/host/core/apps/web")).toBe("/host");
    expect(tracingRoot(undefined, "/host/core/apps/web")).toBe("/host/core");
  });

  it("is what the config traces from", () => {
    expect(nextConfig.outputFileTracingRoot).toBe(tracingRoot(process.env.BACKCAST_TRACING_ROOT));
  });
});
