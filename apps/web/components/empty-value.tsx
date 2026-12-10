import { removedFor, type Removed } from "../lib/retention.ts";

/**
 * A table cell's empty value: "No data", or, for a period the data retention setting removed, why,
 * in body text that wraps so it fits a phone (ADR 0025).
 */
export function EmptyValue({ removed, to }: { removed: Removed | null; to: string }) {
  const why = removedFor(removed, to);
  if (!why) return <>No data</>;
  return <span className="font-sans text-xs whitespace-normal text-muted">{why}</span>;
}
