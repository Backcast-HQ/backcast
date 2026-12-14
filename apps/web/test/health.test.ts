import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "../app/api/health/route.ts";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GET /api/health", () => {
  it("says it's up and which release is running", async () => {
    vi.stubEnv("BACKCAST_VERSION", "0.10.0");
    const res = GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, version: "0.10.0" });
  });

  it("reports dev for a build without a release version", async () => {
    vi.stubEnv("BACKCAST_VERSION", "");
    expect(await GET().json()).toEqual({ ok: true, version: "dev" });
  });
});
