// Which streams a config change resets (ADR 0044, Decision 2): a stream that declares
// `readsConfig` is reset only by a change to a key it reads; any other reads all of config. The
// `picks` key is the SDK's own: no connector stream reads it, and the picked stream tracks each
// pick's backfill itself, so changing picks resets no stream.

import { PICKED_STREAM, PICKS_CONFIG_KEY } from "./fields.ts";
import type { ConnectorDefinition } from "./types.ts";

type Config = Readonly<Record<string, unknown>>;

/** JSON with object keys sorted, so two equal configs compare equal whatever their key order. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.keys(value)
      .sort()
      .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stable((value as Record<string, unknown>)[k])}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/** The config keys whose values differ between two configs. */
export function changedConfigKeys(before: Config, after: Config): string[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].filter((k) => stable(before[k]) !== stable(after[k])).sort();
}

/**
 * The config keys a stream's rows depend on, or null for every key but `picks`. The picked
 * stream reads the connector's config too (the property or account it reads), but not `picks`
 * as a whole: each pick keeps its own state.
 */
export function configKeysRead<C, K>(
  connector: ConnectorDefinition<C, K>,
  stream: string,
): readonly string[] | null {
  if (stream === PICKED_STREAM) return null;
  return connector.streams.find((s) => s.name === stream)?.readsConfig ?? null;
}

/**
 * The part of a config a stream's rows depend on, as a stable string: the stream's state is still
 * good for a config whose part is the same (`saveState` compares these).
 */
export function configReadBy<C, K>(
  connector: ConnectorDefinition<C, K>,
  stream: string,
  config: Config,
): string {
  const keys = configKeysRead(connector, stream);
  const part = Object.fromEntries(
    Object.entries(config).filter(([k]) =>
      keys === null ? k !== PICKS_CONFIG_KEY : keys.includes(k),
    ),
  );
  return stable(part);
}

/**
 * The streams a config change resets, so their next run reads their history again: each stream
 * reading a changed key, and the picked stream when anything but `picks` changed.
 */
export function streamsToReset<C, K>(
  connector: ConnectorDefinition<C, K>,
  before: Config,
  after: Config,
): string[] {
  const changed = changedConfigKeys(before, after);
  const names = [
    ...connector.streams.map((s) => s.name),
    ...(connector.fields ? [PICKED_STREAM] : []),
  ];
  return names.filter((name) => {
    const keys = configKeysRead(connector, name);
    return changed.some((k) => (keys === null ? k !== PICKS_CONFIG_KEY : keys.includes(k)));
  });
}
