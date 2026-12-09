import { describe, expect, it } from "vitest";
import { Throttle } from "../lib/throttle.ts";

describe("Throttle", () => {
  it("allows the limit, then says how long to wait", () => {
    const t = new Throttle({ limit: 3, windowMs: 60_000 });
    expect([t.hit("a", 0), t.hit("a", 1), t.hit("a", 2)]).toEqual([0, 0, 0]);
    expect(t.hit("a", 10_000)).toBe(50);
    // Other keys have their own count.
    expect(t.hit("b", 10_000)).toBe(0);
  });

  it("checks a key without counting it", () => {
    const t = new Throttle({ limit: 2, windowMs: 60_000 });
    expect(t.wait("a", 0)).toBe(0);
    expect(t.wait("a", 0)).toBe(0);
    t.hit("a", 0);
    expect(t.wait("a", 1)).toBe(0);
    t.hit("a", 1);
    expect(t.wait("a", 30_000)).toBe(30);
    expect(t.wait("a", 60_000)).toBe(0);
  });

  it("starts a new window once the old one ends", () => {
    const t = new Throttle({ limit: 1, windowMs: 1000 });
    expect(t.hit("a", 0)).toBe(0);
    expect(t.hit("a", 999)).toBe(1);
    expect(t.hit("a", 1000)).toBe(0);
  });

  it("forgets a key on reset", () => {
    const t = new Throttle({ limit: 1, windowMs: 1000 });
    t.hit("a", 0);
    t.reset("a");
    expect(t.hit("a", 1)).toBe(0);
  });

  it("past maxKeys, drops ended windows first, then the oldest unblocked key", () => {
    const t = new Throttle({ limit: 2, windowMs: 1000, maxKeys: 2 });
    t.hit("ended", 0);
    t.hit("old", 500);
    t.hit("new", 1200); // "ended" has ended, so it goes and "old" stays
    expect(t.hit("old", 1300)).toBe(0);
    expect(t.hit("old", 1300)).toBe(1); // counted twice in all: still remembered
    t.hit("newer", 1300); // over again: "new" is the oldest unblocked key
    expect(t.hit("new", 1301)).toBe(0);
    expect(t.hit("new", 1301)).toBe(0); // started over, so it was dropped
  });

  it("never drops a blocked key, however many other keys arrive", () => {
    const t = new Throttle({ limit: 1, windowMs: 60_000, maxKeys: 3 });
    t.hit("target", 0);
    for (let i = 0; i < 100; i += 1) t.hit(`flood-${i}`, 1);
    expect(t.wait("target", 2)).toBe(60);
  });
});
