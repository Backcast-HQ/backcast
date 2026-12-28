import { METRICS } from "./catalog.ts";

/** Plural words in the catalog's labels (`orders`, `clicks`): a small count before one is checked. */
export const METRIC_WORDS: ReadonlySet<string> = new Set(
  METRICS.flatMap((m) =>
    m.label
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter((w) => w.length > 3 && w.endsWith("s") && !w.endsWith("ss")),
  ),
);
