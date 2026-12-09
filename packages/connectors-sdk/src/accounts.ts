import { isTimeZone } from "./dates.ts";
import { PermanentError } from "./errors.ts";
import type {
  AccountContext,
  AccountInfo,
  ConnectorContext,
  ConnectorDefinition,
} from "./types.ts";

const blank = (value: unknown) => typeof value !== "string" || value.trim() === "";

/** Why an account's details are unusable, or null if they're fine. */
export function accountProblem(account: AccountInfo): string | null {
  if (blank(account.id) || blank(account.name)) return "needs an id and a name";
  if (account.parentId !== undefined && blank(account.parentId)) return "has a blank parentId";
  if (account.timeZone !== null && !isTimeZone(account.timeZone)) {
    return `has time zone ${String(account.timeZone)}, not an IANA zone`;
  }
  if (account.currency !== null && !/^[A-Z]{3}$/.test(String(account.currency))) {
    return `has currency ${String(account.currency)}, not an ISO 4217 code`;
  }
  return null;
}

/** Throws `PermanentError` if the account's details are unusable. */
export function assertAccountInfo(account: AccountInfo): void {
  const problem = accountProblem(account);
  if (problem !== null)
    throw new PermanentError(`account ${JSON.stringify(account.id)} ${problem}`);
}

export interface DiscoveredAccounts {
  accounts: AccountInfo[];
  /** Accounts left out because their details are unusable, so the picker can say why. */
  rejected: { id: string; reason: string }[];
}

/**
 * The accounts the credentials reach. One bad account (a manager's child with no name) is left
 * out and reported, never allowed to hide the rest. Empty if the connector can't list accounts.
 */
export async function discoverAccounts<C, K>(
  connector: ConnectorDefinition<C, K>,
  ctx: AccountContext<K>,
): Promise<DiscoveredAccounts> {
  const found: DiscoveredAccounts = { accounts: [], rejected: [] };
  if (connector.listAccounts === undefined) return found;
  const seen = new Set<string>();
  for (const account of await connector.listAccounts(ctx)) {
    const reason = seen.has(account.id) ? "is listed twice" : accountProblem(account);
    if (reason === null) {
      seen.add(account.id);
      found.accounts.push(account);
    } else {
      found.rejected.push({ id: String(account.id), reason });
      ctx.log("account left out of discovery", { id: String(account.id), reason });
    }
  }
  return found;
}

/**
 * The identity a login's credentials belong to, from the connector's `identityKey`, checked; null
 * when the connector has none (API keys and shop tokens), and the core fingerprints the
 * credentials instead (ADR 0010).
 */
export async function loginIdentity<C, K>(
  connector: ConnectorDefinition<C, K>,
  ctx: AccountContext<K>,
): Promise<string | null> {
  if (connector.identityKey === undefined) return null;
  const key = await connector.identityKey(ctx);
  // Untrimmed keys would make one identity look like two.
  if (typeof key !== "string" || key.trim() === "" || key !== key.trim() || key.length > 200) {
    throw new PermanentError(`${connector.id} identityKey returned an unusable key`);
  }
  return key;
}

/** The configured account's zone and currency, checked; null if the connector can't say. */
export async function describeConnectedAccount<C, K>(
  connector: ConnectorDefinition<C, K>,
  ctx: ConnectorContext<C, K>,
): Promise<AccountInfo | null> {
  if (connector.describeAccount === undefined) return null;
  const account = await connector.describeAccount(ctx);
  assertAccountInfo(account);
  return account;
}
