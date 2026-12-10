import type { CustomMetricSources } from "@backcast/semantic";

/** A custom metric one connection feeds, and the other connections summed into it with it. */
export interface CustomMetricFeed {
  metric: string;
  /** The column's header in this connection. */
  header: string;
  /**
   * Names of the other connections in reports that feed the same key. Only set while this one is
   * in reports too: otherwise nothing is summed with it.
   */
  summedWith: string[];
}

/** Each connection's custom metrics, by connection id, from the brand's sources. */
export function feedsByConnection(
  sources: readonly CustomMetricSources[],
): Map<string, CustomMetricFeed[]> {
  const feeds = new Map<string, CustomMetricFeed[]>();
  for (const { metric, connections } of sources) {
    for (const c of connections) {
      const summedWith = c.inReports
        ? connections.filter((o) => o.id !== c.id && o.inReports).map((o) => o.name)
        : [];
      const list = feeds.get(c.id) ?? [];
      list.push({ metric, header: c.header, summedWith });
      feeds.set(c.id, list);
    }
  }
  return feeds;
}
