// Whose days a connection's numbers are counted on (ADR 0028). Pure, so it's tested without a
// database or a platform.
import type { ConnectorDefinition } from "@backcast/connectors-sdk";

type Streams = Pick<ConnectorDefinition<unknown, unknown>, "streams">;

/**
 * The zone a connection's daily totals start and end their days in: the account's, UTC, or the
 * one zone the platform always reports in (Search Console: Pacific). Null when it has no daily
 * totals (Shopify's records) or no zone recorded (a CSV file).
 */
export function daysZone(connector: Streams, accountTimeZone: string | null): string | null {
  for (const s of connector.streams) {
    // Records carry a timestamp and land on the brand's days exactly.
    if (s.grain === "record") continue;
    const zone =
      s.timeZone === "account" ? accountTimeZone : s.timeZone === "utc" ? "UTC" : s.timeZone.fixed;
    if (zone !== null) return zone;
  }
  return null;
}

/**
 * `daysZone` when it isn't the brand's zone; null when the connection's days are the brand's,
 * which includes one connected in the brand's zone (HubSpot).
 */
export function otherDaysZone(
  connector: Streams,
  accountTimeZone: string | null,
  brandZone: string,
): string | null {
  const zone = daysZone(connector, accountTimeZone);
  return zone === null || sameZone(zone, brandZone) ? null : zone;
}

/** Two IANA names for the same zone (`UTC` and `Etc/UTC`) are the same zone. */
function sameZone(a: string, b: string): boolean {
  if (a === b) return true;
  const canonical = (z: string) => {
    try {
      return new Intl.DateTimeFormat("en-US", { timeZone: z }).resolvedOptions().timeZone;
    } catch {
      return z;
    }
  };
  return canonical(a) === canonical(b);
}

/** One line for a connection whose days aren't the brand's, with the zone as people read it. */
export function otherDaysNote(zone: string): string {
  return `The platform counts its days in ${zone.replaceAll("_", " ")}. Each one counts as the brand's day of the same date.`;
}
