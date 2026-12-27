// Whether a chart has drawn, on the chart's own element (`data-chart`), for a page that must know
// when it can be printed (ADR 0059). A chart draws after its library arrives, in the browser, so the
// HTML alone can't say. One that can't load, or takes too long, says so in words and counts as
// finished: a page waiting on it is never left waiting.

/** How long a chart's library or map outline may take before the chart says it couldn't load. */
export const CHART_TIMEOUT_MS = 20_000;
export const CHART_FAILED = "The chart couldn\u2019t load.";
/** The charts a page still waits for. */
export const CHART_LOADING_SELECTOR = '[data-chart="loading"]';

interface ChartBox {
  dataset: Record<string, string | undefined> | DOMStringMap;
  textContent: string | null;
}

/** Marks a chart as drawn. */
export function chartDrawn(box: ChartBox): void {
  box.dataset.chart = "drawn";
}

/** Marks a chart as waiting to draw, as its element starts out. */
export function chartLoading(box: ChartBox): void {
  box.dataset.chart = "loading";
}

/**
 * What `loading` gives, or null when it failed. After `timeoutMs` the box says the chart couldn't
 * load; if the library arrives later than that, the words go and the chart can still draw.
 */
export async function loadChart<T>(
  box: ChartBox,
  loading: Promise<T>,
  timeoutMs = CHART_TIMEOUT_MS,
): Promise<T | null> {
  let said = false;
  const fail = () => {
    said = true;
    box.textContent = CHART_FAILED;
    box.dataset.chart = "failed";
  };
  const timer = setTimeout(fail, timeoutMs);
  try {
    const loaded = await loading;
    if (said) box.textContent = "";
    return loaded;
  } catch {
    if (!said) fail();
    return null;
  } finally {
    clearTimeout(timer);
  }
}
