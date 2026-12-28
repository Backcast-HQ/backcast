import { describe, expect, it } from "vitest";
import {
  MAX_SHOWN,
  showMs,
  shownToasts,
  toastSide,
  withToast,
  type ToastItem,
} from "../src/toast-queue.ts";

let id = 0;
const item = (tone: ToastItem["tone"], message: string): ToastItem => ({
  id: (id += 1),
  tone,
  message,
});
const queue = (...items: ToastItem[]) =>
  items.reduce<ToastItem[]>((list, next) => withToast(list, next), []);
const words = (list: ToastItem[]) => list.map((t) => t.message);

describe("the toasts that are up", () => {
  it("keeps several, the newest last", () => {
    expect(words(queue(item("success", "a"), item("error", "b")))).toEqual(["a", "b"]);
  });

  it("replaces the same words said again, with a new toast so they're read out again", () => {
    const first = item("success", "Saved.");
    const again = item("success", "Saved.");
    expect(queue(first, item("error", "b"), again).map((t) => t.message)).toEqual(["b", "Saved."]);
    expect(queue(first, again)).toEqual([again]);
  });

  it("keeps a success and an error with the same words apart", () => {
    expect(queue(item("success", "a"), item("error", "a"))).toHaveLength(2);
  });

  it("drops the oldest successes past the limit, never an error or the newest", () => {
    const list = queue(
      item("success", "s1"),
      item("error", "e1"),
      item("success", "s2"),
      item("error", "e2"),
    );
    expect(words(list)).toEqual(["e1", "s2", "e2"]);
    expect(words(queue(...list, item("error", "e3"), item("success", "s3")))).toEqual([
      "e1",
      "e2",
      "e3",
      "s3",
    ]);
  });

  it("shows the newest and counts the errors behind them", () => {
    const list = queue(...["1", "2", "3", "4", "5"].map((m) => item("error", m)));
    expect(list).toHaveLength(5);
    const { shown, more } = shownToasts(list);
    expect(shown).toHaveLength(MAX_SHOWN);
    expect(words(shown)).toEqual(["3", "4", "5"]);
    expect(more).toBe(2);
    expect(shownToasts([])).toEqual({ shown: [], more: 0 });
  });

  it("gives longer words longer to be read, and six seconds at least", () => {
    expect(showMs("Saved.")).toBe(6000);
    expect(showMs("x".repeat(100))).toBe(8000);
  });
});

describe("which edge they sit at", () => {
  // A phone, 812 tall, with one toast above the assistant's bar.
  const atFoot = { left: 16, right: 359, top: 680, bottom: 732 };
  const atTop = { left: 16, right: 359, top: 16, bottom: 68 };
  const box = (top: number, bottom: number) => ({ left: 20, right: 200, top, bottom });

  it("is the foot, unless they'd cover the focused control", () => {
    expect(toastSide("bottom", atFoot, box(300, 340))).toBe("bottom");
    expect(toastSide("bottom", atFoot, box(700, 740))).toBe("top");
    expect(toastSide("bottom", atFoot, { ...box(700, 740), left: 360, right: 370 })).toBe("bottom");
  });

  it("stays at the top until it would cover the focused control there", () => {
    expect(toastSide("top", atTop, box(300, 340))).toBe("top");
    expect(toastSide("top", atTop, box(700, 740))).toBe("top");
    expect(toastSide("top", atTop, box(40, 80))).toBe("bottom");
  });

  it("is the foot for a control it would cover at either edge", () => {
    expect(toastSide("bottom", atFoot, box(0, 812))).toBe("bottom");
  });
});
