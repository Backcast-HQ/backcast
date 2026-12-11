import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../lib/db.ts", () => ({ getDb: vi.fn() }));

const { DEMO_WORKSPACE, offersDemo } = await import("../lib/demo.ts");

describe("offersDemo", () => {
  const own = { id: "00000000-0000-4000-8000-000000000001" };

  it("offers the loaded demo to anyone not in it, with or without workspaces", () => {
    expect(offersDemo([], true)).toBe(true);
    expect(offersDemo([own], true)).toBe(true);
  });

  it("doesn't offer it to someone already in it", () => {
    expect(offersDemo([own, { id: DEMO_WORKSPACE.id }], true)).toBe(false);
  });

  it("doesn't offer it when the install hasn't loaded it", () => {
    expect(offersDemo([], false)).toBe(false);
    expect(offersDemo([own], false)).toBe(false);
  });
});
