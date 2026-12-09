import { describe, expect, it } from "vitest";
import { appNow } from "../lib/clock.ts";

const real = () => new Date("2027-03-04T05:06:07Z");

describe("appNow", () => {
  it("is the real time when nothing pins it", () => {
    expect(appNow({}, real).toISOString()).toBe("2027-03-04T05:06:07.000Z");
  });

  it("uses BACKCAST_E2E_NOW outside production", () => {
    const env = { BACKCAST_E2E_NOW: "2026-12-15T12:00:00Z", NODE_ENV: "development" };
    expect(appNow(env, real).toISOString()).toBe("2026-12-15T12:00:00.000Z");
  });

  it("ignores BACKCAST_E2E_NOW in production", () => {
    const env = { BACKCAST_E2E_NOW: "2026-12-15T12:00:00Z", NODE_ENV: "production" };
    expect(appNow(env, real).toISOString()).toBe("2027-03-04T05:06:07.000Z");
  });

  it("refuses a pinned time it can't read", () => {
    expect(() => appNow({ BACKCAST_E2E_NOW: "soon" }, real)).toThrow(/not a time/);
  });
});
