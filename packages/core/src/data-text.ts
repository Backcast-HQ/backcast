// Text in Backcast's data (brand, campaign, effort and connection names, sheet headers, dimension
// values) was written by other people. When a tool's result goes to a model, as the MCP server's
// text results (ADR 0021) and the in-app assistant's tool results (ADR 0024) do, it's wrapped in an
// element that marks it as data, and its JSON can't close that element or pass itself off as
// anything else.

/** The element every tool result's text is wrapped in. */
export const DATA_TAG = "backcast-data";

/**
 * A value as JSON a reader can't mistake for anything else: `<`, `>`, `&` and backticks are
 * escaped, so no string inside can close the data element, open another, or end a code fence.
 * It's still JSON, and parses back to the same value.
 */
export function inertJson(value: unknown): string {
  return JSON.stringify(value).replace(
    /[<>&`]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

/** A tool's result as marked text: `<backcast-data tool="…">{json}</backcast-data>`. */
export function dataText(tool: string, value: unknown): string {
  return `<${DATA_TAG} tool="${tool}">${inertJson(value)}</${DATA_TAG}>`;
}
