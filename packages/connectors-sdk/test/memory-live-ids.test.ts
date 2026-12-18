// The in-memory destination's live-id passes behave as the warehouse's (ADR 0041).
import { describe, expect, it } from "vitest";
import { MemoryDestination } from "../src/testing/index.ts";
import type { BaseRow } from "../src/types.ts";

const deals = (ids: string[]) => ids.map((dealId) => ({ date: "2026-03-01", dealId }) as BaseRow);
const ids = (n: number) => Array.from({ length: n }, (_, i) => String(i + 1));

const landed = async (n: number) => {
  const dest = new MemoryDestination();
  await dest.replaceGroups("c1", "deals", "dealId", ids(n), deals(ids(n)));
  return dest;
};
const held = (dest: MemoryDestination) =>
  dest
    .rows("c1", "deals")
    .map((r) => (r as unknown as { dealId: string }).dealId)
    .sort();

describe("MemoryDestination live ids", () => {
  it("deletes the groups the listing left out", async () => {
    const dest = await landed(20);
    const listing = await dest.beginLiveIds("c1", "deals");
    await dest.stageLiveIds(listing, [...ids(18), "1"]);
    expect(await dest.reconcileLiveIds(listing)).toEqual({
      held: false,
      listed: 18,
      heldGroups: 20,
      deleted: 2,
    });
    expect(held(dest)).toEqual(ids(18).sort());
    expect(dest.listing(listing)).toBeUndefined();
  });

  it("keeps a group landed after the listing started", async () => {
    const dest = await landed(20);
    const listing = await dest.beginLiveIds("c1", "deals");
    await dest.replaceGroups("c1", "deals", "dealId", ["20"], deals(["20"]));
    await dest.stageLiveIds(listing, ids(19));
    expect(await dest.reconcileLiveIds(listing)).toMatchObject({ deleted: 0 });
  });

  it("holds a pass over the limit until it's released", async () => {
    const dest = await landed(20);
    const listing = await dest.beginLiveIds("c1", "deals");
    await dest.stageLiveIds(listing, ids(9));
    expect(await dest.reconcileLiveIds(listing)).toMatchObject({ held: expect.any(String) });
    expect(held(dest)).toHaveLength(20);
    await expect(dest.reconcileLiveIds(listing, { holdLifted: true })).rejects.toThrow();
    dest.release(listing);
    expect(await dest.reconcileLiveIds(listing, { holdLifted: true })).toMatchObject({
      held: false,
      deleted: 11,
    });
    expect(held(dest)).toEqual(ids(9).sort());
  });

  it("abandons a listing, and a new one replaces the last", async () => {
    const dest = await landed(3);
    const first = await dest.beginLiveIds("c1", "deals");
    const second = await dest.beginLiveIds("c1", "deals");
    expect(dest.listing(first)).toBeUndefined();
    await dest.abandonLiveIds(second);
    expect(dest.listing(second)).toBeUndefined();
    expect(held(dest)).toHaveLength(3);
  });
});
