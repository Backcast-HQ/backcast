// A transaction's queries run one after another (inOrder): never two at once on its connection.
import { describe, expect, it } from "vitest";
import { inOrder } from "../src/in-order.ts";

describe("inOrder", () => {
  it("starts each only after the one before it has finished, and keeps their order", async () => {
    let running = 0;
    let most = 0;
    const out = await inOrder([30, 10, 20], async (ms, i) => {
      running++;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, ms));
      running--;
      return `${i}:${ms}`;
    });
    expect(out).toEqual(["0:30", "1:10", "2:20"]);
    expect(most).toBe(1);
  });

  it("takes plain values as well as promises", async () => {
    expect(await inOrder([1, 2], (n) => (n === 1 ? n : Promise.resolve(n * 10)))).toEqual([1, 20]);
  });
});
