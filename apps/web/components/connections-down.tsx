import { Alert } from "@backcast/ui";
import Link from "next/link";
import { DOWN_REASONS, providerName, type DownConnection } from "../lib/connections.ts";

/**
 * The banner on a brand's Overview and Connections pages while any of its connections is down:
 * each one, what's wrong in words, and a link to its card. Shows whether or not email is set up.
 * Account names come from the platforms and are rendered as text only.
 */
export function ConnectionsDown({
  down,
  connectionsHref,
}: {
  down: readonly DownConnection[];
  /** The brand's Connections page. */
  connectionsHref: string;
}) {
  if (down.length === 0) return null;
  const failing = down.some((d) => d.reason === "failing");
  return (
    <Alert tone={failing ? "danger" : "warning"} role="status" aria-labelledby="connections-down">
      <p id="connections-down" className="font-medium">
        {down.length === 1
          ? "A connection is down, so its data isn't up to date."
          : `${down.length} connections are down, so their data isn't up to date.`}
      </p>
      <ul className="mt-1 flex flex-col gap-1">
        {down.map((d) => (
          <li key={d.id}>
            <Link
              href={`${connectionsHref}#connection-${d.id}`}
              className="font-medium underline underline-offset-2"
            >
              {providerName(d.provider)}: {d.name}
            </Link>{" "}
            {DOWN_REASONS[d.reason]}.
          </li>
        ))}
      </ul>
    </Alert>
  );
}
