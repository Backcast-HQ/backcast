// The accounts a login lists, as the account pickers show them. Pure, so it's tested without a
// database or a platform.
import type { AccountInfo } from "@backcast/connectors-sdk";
import type { PickableAccount } from "../components/account-picker.tsx";
import type { ProviderSetup } from "./connect.ts";
import { otherDaysZone } from "./days-zone.ts";

/**
 * Each listed account with its ID, zone and currency in a line, a note where it counts its days in
 * another zone than the brand's (ADR 0028), and whether the brand already has it (`connected`):
 * through this very login (`served`), or only through others.
 */
export function pickableAccounts(
  setup: Pick<ProviderSetup, "connector" | "brandZone">,
  accounts: readonly AccountInfo[],
  brandZone: string,
  connected: ReadonlySet<string>,
  served: ReadonlySet<string> = new Set(),
): PickableAccount[] {
  return accounts.map((a) => {
    // A connection made in the brand's zone (HubSpot) is on the brand's days whatever the account.
    const other = setup.brandZone ? null : otherDaysZone(setup.connector, a.timeZone, brandZone);
    return {
      id: a.id,
      name: a.name,
      detail: [a.id, a.timeZone?.replaceAll("_", " "), a.currency].filter(Boolean).join(" · "),
      zoneNote: other
        ? `Counts its days in ${other.replaceAll("_", " ")}, not the brand's ${brandZone.replaceAll("_", " ")}.`
        : null,
      connected: served.has(a.id) ? "login" : connected.has(a.id) ? "other" : null,
    };
  });
}

/**
 * The accounts ticked across "Connect Google"'s products, by login: each value is
 * `<login id>:<account id>`, and account IDs can hold colons. Anything else is dropped.
 */
export function picksByLogin(values: readonly unknown[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const v of values) {
    if (typeof v !== "string") continue;
    const at = v.indexOf(":");
    const login = v.slice(0, at);
    const account = v.slice(at + 1);
    if (at < 0 || !/^[0-9a-f-]{36}$/i.test(login) || !account) continue;
    out.set(login, [...(out.get(login) ?? []), account]);
  }
  return out;
}
