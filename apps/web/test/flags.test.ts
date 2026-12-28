// Timeline flags on charts (ADR 0053): the defaults by place, a chart's place from its sources,
// which period a flag falls in, markers too close to tap joined into one, and a flag in words.
import type { QueryFlag } from "@backcast/core";
import { describe, expect, it } from "vitest";
import {
  defaultGroups,
  flagDetail,
  flagsByPeriod,
  markersAt,
  markerWidth,
  markerWords,
  MARKER_PX,
  placeOf,
} from "../lib/flags.ts";

const flag = (over: Partial<QueryFlag>): QueryFlag => ({
  kind: "note",
  date: "2026-03-02",
  through: null,
  label: "Sale started",
  source: null,
  connection_id: null,
  object: null,
  ...over,
});
const days = ["2026-03-01", "2026-03-02", "2026-03-03", "2026-03-04"].map((d) => ({
  from: d,
  to: d,
}));
const all = { notes: true, changes: true, creative: true, posts: true, efforts: true };

describe("timeline flags", () => {
  it("shows notes and campaign changes everywhere, creative and posts in ad and Posts views", () => {
    expect(defaultGroups("overview")).toEqual({
      notes: true,
      changes: true,
      creative: false,
      posts: false,
      efforts: false,
    });
    expect(defaultGroups("ads").creative).toBe(true);
    expect(defaultGroups("posts").posts).toBe(true);
    expect(defaultGroups("other").creative).toBe(false);
  });

  it("calls a chart of ad metrics an ad view, and anything mixed other", () => {
    expect(placeOf(["spend@meta-ads", "roas@google-ads"], false)).toBe("ads");
    expect(placeOf(["followers@instagram"], false)).toBe("posts");
    expect(placeOf(["spend@meta-ads", "revenue@shopify"], false)).toBe("other");
    expect(placeOf(["spend@meta-ads"], true)).toBe("overview");
  });

  it("puts each flag in its period, a run of days in its first, and hides kinds toggled off", () => {
    const byPeriod = flagsByPeriod(
      days,
      [
        flag({}),
        flag({ kind: "campaign_change", label: "Campaign budget changed", date: "2026-03-02" }),
        flag({ date: "2026-02-25", through: "2026-03-03", label: "Spring sale" }),
        flag({ kind: "creative_launched", date: "2026-03-04", label: "Creative launched" }),
        flag({ date: "2026-04-01" }),
      ],
      { ...all, creative: false },
    );
    expect([...byPeriod.entries()].map(([i, fs]) => [i, fs.map((f) => f.label)])).toEqual([
      [1, ["Sale started", "Campaign budget changed"]],
      [0, ["Spring sale"]],
    ]);
  });

  it("joins markers closer than a tap target, so each can be tapped on a phone", () => {
    const byPeriod = flagsByPeriod(
      days,
      [flag({ date: "2026-03-01" }), flag({ date: "2026-03-02" }), flag({ date: "2026-03-04" })],
      all,
    );
    // 10 px apart: the first two are one marker.
    const narrow = markersAt(byPeriod, [5, 15, 25, 35]);
    expect(narrow.map((m) => [m.first, m.last, m.flags.length])).toEqual([
      [0, 1, 2],
      [3, 3, 1],
    ]);
    const wide = markersAt(byPeriod, [0, MARKER_PX, MARKER_PX * 2, MARKER_PX * 3]);
    expect(wide).toHaveLength(3);
    expect(markerWords(2, "Mar 1 – Mar 2")).toBe("2 flags, Mar 1 – Mar 2");
  });

  it("never leaves two markers overlapping, however joining moves or widens one", () => {
    const on = (periods: number[], each = 1) =>
      new Map(periods.map((i) => [i, Array.from({ length: each }, () => flag({}))]));
    // 0 and 20 join at 10, which is only 15 from the next day's 25: that joins too.
    expect(markersAt(on([0, 1, 2]), [0, 20, 25]).map((m) => [m.first, m.last, m.x])).toEqual([
      [0, 2, 12.5],
    ]);
    // Every day for a quarter, at a few widths and flags a day.
    for (const step of [3, 7.6, 11, 13, 23]) {
      for (const each of [1, 4, 30]) {
        const days = Array.from({ length: 90 }, (_, i) => i).filter((i) => i % 5 !== 3);
        const markers = markersAt(
          on(days, each),
          Array.from({ length: 90 }, (_, i) => i * step),
        );
        markers.slice(1).forEach((m, i) => {
          const before = markers[i];
          if (!before) return;
          const room = (markerWidth(m.flags.length) + markerWidth(before.flags.length)) / 2;
          expect(m.x - before.x).toBeGreaterThanOrEqual(room);
        });
        expect(markers.reduce((n, m) => n + m.flags.length, 0)).toBe(days.length * each);
      }
    }
  });

  it("words a flag: what changed, on what, from where, and how precise", () => {
    expect(
      flagDetail(
        flag({
          kind: "campaign_change",
          label: "Ad set status changed",
          source: "meta-ads",
          object: { level: "ad_group", id: "1", name: "UGC set" },
          change: {
            kind: "status",
            old_value: "ACTIVE",
            new_value: "PAUSED",
            precision: "on_or_before",
          },
        }),
        { "meta-ads": "Meta Ads" },
      ),
    ).toEqual({
      what: "Ad set status changed",
      on: "UGC set",
      source: "Meta Ads",
      note: "ACTIVE → PAUSED · on or before this day",
    });
    expect(flagDetail(flag({ note: { id: "x", shared: true } }), {}).note).toBe("Shared");
    expect(
      flagDetail(
        flag({
          kind: "creative_refresh",
          label: "Creative refresh: 2 ads",
          ads: [
            { id: "1", name: "Unboxing" },
            { id: "2", name: null },
          ],
        }),
        {},
      ).note,
    ).toBe("Unboxing, 2");
  });
});
