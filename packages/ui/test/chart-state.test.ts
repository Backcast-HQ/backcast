// A chart's state on its element (ADR 0059): a renderer prints once none is still loading, so every
// way a chart can end must leave that state.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHART_FAILED, CHART_TIMEOUT_MS, chartDrawn, loadChart } from "../src/chart-state.ts";

const box = () => ({
  dataset: { chart: "loading" } as Record<string, string | undefined>,
  textContent: "" as string | null,
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("loadChart", () => {
  it("leaves the chart loading until it's drawn", async () => {
    const el = box();
    expect(await loadChart(el, Promise.resolve("echarts"))).toBe("echarts");
    expect(el).toEqual({ dataset: { chart: "loading" }, textContent: "" });
    chartDrawn(el);
    expect(el.dataset.chart).toBe("drawn");
    // Its timer has gone with it.
    await vi.advanceTimersByTimeAsync(CHART_TIMEOUT_MS);
    expect(el.dataset.chart).toBe("drawn");
  });

  it("says the chart couldn't load when its library fails", async () => {
    const el = box();
    expect(await loadChart(el, Promise.reject(new Error("offline")))).toBeNull();
    expect(el).toEqual({ dataset: { chart: "failed" }, textContent: CHART_FAILED });
  });

  it("gives up on a library that never arrives, and draws if it comes after all", async () => {
    const el = box();
    let arrive: (v: string) => void = () => undefined;
    const loading = loadChart(el, new Promise<string>((resolve) => (arrive = resolve)));
    await vi.advanceTimersByTimeAsync(CHART_TIMEOUT_MS - 1);
    expect(el.dataset.chart).toBe("loading");
    await vi.advanceTimersByTimeAsync(1);
    expect(el).toEqual({ dataset: { chart: "failed" }, textContent: CHART_FAILED });
    arrive("echarts");
    expect(await loading).toBe("echarts");
    expect(el.textContent).toBe("");
  });
});
