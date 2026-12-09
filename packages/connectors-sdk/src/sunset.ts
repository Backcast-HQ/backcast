import { daysBetween, type DateString } from "./dates.ts";
import { PermanentError } from "./errors.ts";
import type { ConnectorDefinition } from "./types.ts";

export const SUNSET_WARNING_DAYS = 90;

export interface SunsetWarning {
  connector: string;
  version: string;
  sunsetsOn: DateString;
  daysLeft: number;
}

/**
 * Supported API versions retired within `withinDays` (or already): the default and every
 * `alsoSupported` one. CI uses it to say which versions to move to or drop.
 */
export function apiSunsetWarnings(
  connectors: readonly Pick<ConnectorDefinition, "id" | "api">[],
  today: DateString,
  withinDays = SUNSET_WARNING_DAYS,
): SunsetWarning[] {
  return connectors.flatMap(({ id, api }) =>
    [api, ...(api.alsoSupported ?? [])].flatMap(({ version, sunsetsOn }) => {
      if (sunsetsOn === null) return [];
      const daysLeft = daysBetween(today, sunsetsOn);
      return daysLeft <= withinDays ? [{ connector: id, version, sunsetsOn, daysLeft }] : [];
    }),
  );
}

/**
 * The API version a connection uses: its config's choice, or the default. Throws
 * `PermanentError` if the connector no longer supports the chosen version, so the connection fails
 * loudly instead of calling a version nobody tested.
 */
export function connectionApiVersion<C>(
  connector: Pick<ConnectorDefinition<C>, "id" | "api" | "apiVersionOf">,
  config: C,
): { version: string; sunsetsOn: DateString | null } {
  const chosen = connector.apiVersionOf?.(config);
  if (chosen === undefined || chosen === connector.api.version) return connector.api;
  const supported = connector.api.alsoSupported?.find((v) => v.version === chosen);
  if (supported === undefined) {
    throw new PermanentError(
      `${connector.id} no longer supports API version ${chosen}; choose ${connector.api.version}`,
    );
  }
  return supported;
}

/** A connection's version is retired soon, or the connector no longer supports it at all. */
export type ConnectionVersionWarning =
  (SunsetWarning & { dropped: false }) | { connector: string; version: string; dropped: true };

/**
 * A warning for one connection whose version is retired within `withinDays`, or which the
 * connector has dropped (its syncs fail until a person picks a supported version). Never throws,
 * so a job can warn every connection in one pass.
 */
export function connectionSunsetWarning<C>(
  connector: Pick<ConnectorDefinition<C>, "id" | "api" | "apiVersionOf">,
  config: C,
  today: DateString,
  withinDays = SUNSET_WARNING_DAYS,
): ConnectionVersionWarning | null {
  let chosen: { version: string; sunsetsOn: DateString | null };
  try {
    chosen = connectionApiVersion(connector, config);
  } catch {
    return {
      connector: connector.id,
      version: connector.apiVersionOf?.(config) ?? "",
      dropped: true,
    };
  }
  if (chosen.sunsetsOn === null) return null;
  const daysLeft = daysBetween(today, chosen.sunsetsOn);
  return daysLeft <= withinDays
    ? {
        connector: connector.id,
        version: chosen.version,
        sunsetsOn: chosen.sunsetsOn,
        daysLeft,
        dropped: false,
      }
    : null;
}
