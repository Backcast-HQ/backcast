import { Icon } from "@backcast/ui";
import { formatInstant, streamName, syncErrorWords, type LastError } from "../lib/connections.ts";

/**
 * Why a connection's last sync failed: when, which stream, and the stored code in fixed words.
 * The platform's own message is never stored or shown (migration 0031).
 */
export function SyncErrorNote({
  error,
  provider,
  timeZone,
  locale,
  zone = false,
}: {
  error: LastError;
  /** The connection's platform, for words about its own streams. */
  provider?: string | undefined;
  timeZone: string;
  locale?: string | undefined;
  /** Name the zone, on pages that mix brands' zones. */
  zone?: boolean;
}) {
  return (
    <p className="flex items-start gap-2 rounded-md border-l-2 border-danger bg-danger-bg px-3 py-2 text-sm text-text">
      <Icon name="alert" size={14} className="mt-0.5 shrink-0 text-danger" />
      <span className="min-w-0">
        <span className="font-semibold">Last error</span>{" "}
        <span className="text-text-2">
          ({streamName(error.stream)}, {formatInstant(error.at, timeZone, locale, { zone })})
        </span>
        : {syncErrorWords(error.code, provider ? { provider, stream: error.stream } : undefined)}
      </span>
    </p>
  );
}
