// Adding a login and connecting one of its accounts to a brand (ADR 0010), on the server only.
// Credentials go from the form straight to the connector and into the vault: they're never
// returned, logged or put in an error. Each step proves itself against the platform first.
import {
  AccessDeniedError,
  type ConnectorDefinition,
  type AccountContext,
  type AccountInfo,
  type ConnectorContext,
  describeConnectedAccount,
  discoverAccounts,
  freshCredentials,
  loginIdentity,
  PermanentError,
  QuotaExhaustedError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import {
  ConnectionRemovingError,
  credentialStore,
  getBrand,
  getLogin,
  holdLogin,
  linkLogin,
  markLoginReauth,
  MasterKeyError,
  saveConnection,
  saveLogin,
  type Connection,
  type ScopedTx,
  type Vault,
} from "@backcast/db";

export interface CredentialField {
  /** The key in the connector's credentials. */
  name: string;
  label: string;
  /** Secrets are password inputs, never echoed back, never logged. */
  secret: boolean;
  optional?: boolean;
  help?: string;
  /** Tidies what people paste (after trimming) before the connector's schema sees it. */
  normalize?: (value: string) => string;
}

export interface ProviderSetup {
  id: string;
  name: string;
  connector: ConnectorDefinition<unknown, unknown>;
  /** Where to get the credentials, in a sentence. */
  pasteHelp: string;
  fields: readonly CredentialField[];
  /** The pasted credentials hold a refresh token only: trade it for an access token first. */
  refreshFirst?: boolean;
  /** The connection's config for an account the login lists. */
  configFor(account: AccountInfo): Record<string, unknown>;
  /**
   * The login lists no accounts: the person names what to read (a spreadsheet) and maps its
   * columns after signing in, instead of picking from a list.
   */
  source?: "table";
}

export interface ConnectDeps {
  db: Connection;
  vault: Vault;
  workspaceId: string;
  /**
   * Runs a write inside the workspace after checking, in the same transaction, that the person
   * may manage connections. Throws if they may not.
   */
  write: <T>(fn: (tx: ScopedTx) => Promise<T>) => Promise<T>;
  http: (request: Request) => Promise<Response>;
  log: (message: string, fields?: Record<string, unknown>) => void;
  now: () => Date;
}

/** A failure worded for the person connecting. Its message never holds a credential. */
export class ConnectError extends Error {
  override readonly name = "ConnectError";
}

const TIMEOUT_MS = 60_000;

/** The pasted fields as the connector's credentials. Says which field is wrong, never its value. */
export function readCredentials(
  setup: ProviderSetup,
  form: Record<string, unknown>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const field of setup.fields) {
    const value = form[field.name];
    const trimmed = typeof value === "string" ? value.trim() : "";
    const text = trimmed && field.normalize ? field.normalize(trimmed) : trimmed;
    if (text) out[field.name] = text;
    else if (!field.optional) throw new ConnectError(`${field.label} is required.`);
  }
  return out;
}

function fieldLabel(fields: readonly CredentialField[], path: PropertyKey[]): string | null {
  const name = String(path[0] ?? "");
  return fields.find((f) => f.name === name)?.label ?? null;
}

function accountContext(deps: ConnectDeps, credentials: unknown): AccountContext<unknown> {
  return {
    credentials,
    http: deps.http,
    log: deps.log,
    signal: AbortSignal.timeout(TIMEOUT_MS),
    reportUsage: () => {},
  };
}

/** Pasted credentials, checked by the connector's schema, with an access token where needed. */
async function usableCredentials(
  deps: ConnectDeps,
  setup: ProviderSetup,
  pasted: Record<string, string>,
): Promise<{ credentials: unknown; expiresAt: string | null }> {
  const { connector } = setup;
  let candidate: unknown = pasted;
  let expiresAt: string | null = null;
  if (setup.refreshFirst && connector.refresh) {
    const refreshed = await connector.refresh({
      loginId: "new",
      credentials: { ...pasted, accessToken: "" },
      http: deps.http,
      log: deps.log,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    candidate = refreshed.credentials;
    expiresAt = refreshed.expiresAt;
  }
  const parsed = connector.credentialsSchema.safeParse(candidate);
  if (!parsed.success) {
    const label = fieldLabel(setup.fields, parsed.error.issues[0]?.path ?? []);
    // A field the person never typed is the connector's fault, not theirs.
    if (!label) throw new PermanentError(`${setup.id} credentials fail the connector's schema`);
    throw new ConnectError(
      `${label} isn't in the form ${setup.name} uses. Check it and try again.`,
    );
  }
  if (expiresAt !== null && Number.isNaN(Date.parse(expiresAt))) {
    throw new PermanentError(`${setup.id} refresh returned an unusable expiry`);
  }
  return { credentials: parsed.data, expiresAt };
}

/** Keys sorted, so the same credentials always fingerprint the same. */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value).sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/**
 * Proves pasted credentials against the platform, lists what they reach, and saves them as a
 * login of the workspace, sealed. The same login added again (by the platform's identity, or a
 * fingerprint of a key that names no one) is updated, not duplicated. Returns the login's id.
 */
export async function addLogin(
  deps: ConnectDeps,
  setup: ProviderSetup,
  pasted: Record<string, string>,
  opts: { grantedTo?: string } = {},
): Promise<string> {
  // The role first: a refresh may spend the pasted token, so don't make one for nothing.
  await deps.write(async () => undefined);
  // `grantedTo`: the client id of the app a sign-in granted the token to, kept with Shopify's
  // credentials so its shop/redact finds them. Not part of the fingerprint below, so signing in
  // again still finds the same login, and records the app on one made before it was kept.
  const stored = await usableCredentials(
    deps,
    setup,
    opts.grantedTo ? { ...pasted, clientId: opts.grantedTo } : pasted,
  );
  const ctx = accountContext(deps, stored.credentials);
  const identity = await loginIdentity(setup.connector, ctx);
  let label = `${setup.name} login`;
  if (!setup.source) {
    const { accounts } = await discoverAccounts(setup.connector, ctx);
    if (accounts.length === 0) {
      throw new ConnectError(`These credentials work, but reach no ${setup.name} accounts.`);
    }
    if (accounts.length === 1 && accounts[0]) label = accounts[0].name;
  }
  return deps.write(async (tx) => {
    const identityKey =
      // What was pasted, not what a refresh returned, so the same paste always matches.
      identity ?? (await deps.vault.fingerprint(tx, stableJson(pasted), setup.id));
    return saveLogin(tx, deps.vault, deps.workspaceId, {
      provider: setup.id,
      label,
      identityKey,
      stored,
    });
  });
}

async function loginCredentials(
  deps: ConnectDeps,
  setup: ProviderSetup,
  loginId: string,
): Promise<unknown> {
  const login = await deps.write((tx) => getLogin(tx, loginId));
  if (!login || login.provider !== setup.id) throw new ConnectError("That login wasn't found.");
  const store = credentialStore(deps.db, deps.vault, deps.workspaceId);
  return reauthOnRefusal(deps, loginId, () =>
    freshCredentials(
      setup.connector,
      store,
      { loginId, http: deps.http, log: deps.log, signal: AbortSignal.timeout(TIMEOUT_MS) },
      { now: deps.now().toISOString() },
    ),
  );
}

/** A refused saved login is dead for every connection it serves: mark it so, then rethrow. */
async function reauthOnRefusal<T>(
  deps: ConnectDeps,
  loginId: string,
  fn: () => Promise<T>,
): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof ReauthRequiredError) {
      await deps.write((tx) => markLoginReauth(tx, deps.workspaceId, loginId));
    }
    throw error;
  }
}

/** The accounts a saved login reaches, as the platform lists them now. */
export async function loginAccounts(
  deps: ConnectDeps,
  setup: ProviderSetup,
  loginId: string,
): Promise<AccountInfo[]> {
  const credentials = await loginCredentials(deps, setup, loginId);
  const ctx = accountContext(deps, credentials);
  return reauthOnRefusal(deps, loginId, async () => {
    return (await discoverAccounts(setup.connector, ctx)).accounts;
  });
}

/**
 * Connects one of the login's accounts to the brand: checks the login still reaches it, records
 * its zone and currency, runs the connector's check, then saves the connection (or refreshes the
 * brand's existing one for the account) and links the login to it. Returns the connection's id.
 */
export async function connectAccount(
  deps: ConnectDeps,
  setup: ProviderSetup,
  brandId: string,
  loginId: string,
  accountId: string,
): Promise<string> {
  const { connector } = setup;
  const credentials = await loginCredentials(deps, setup, loginId);
  const { accounts } = await reauthOnRefusal(deps, loginId, () =>
    discoverAccounts(connector, accountContext(deps, credentials)),
  );
  const account = accounts.find((a) => a.id === accountId);
  if (!account) throw new ConnectError("This login doesn't reach that account any more.");
  const config = connector.configSchema.safeParse(setup.configFor(account));
  if (!config.success)
    throw new ConnectError(`${setup.name} listed an account Backcast can't use.`);
  return checkAndSave(deps, setup, { brandId, loginId, credentials, account, config: config.data });
}

/**
 * Connects what a person named and mapped (a spreadsheet tab) to the brand with one of the
 * workspace's logins: the config goes through the connector's schema, `describeAccount` names it
 * and `check` proves it, then the connection is saved (or the brand's existing one for the same
 * id is updated with the new mapping) and the login linked. Returns the connection's id.
 */
export async function connectSource(
  deps: ConnectDeps,
  setup: ProviderSetup,
  brandId: string,
  loginId: string,
  source: { id: string; name: string; config: Record<string, unknown> },
): Promise<string> {
  const config = setup.connector.configSchema.safeParse(source.config);
  if (!config.success) throw new ConnectError(`Backcast can't read that ${setup.name} mapping.`);
  const credentials = await loginCredentials(deps, setup, loginId);
  // A kept table's days are the brand's reporting days (the tenant sets the zone, never the
  // source), unless the connector says the source has a zone of its own.
  const brand = await deps.write((tx) => getBrand(tx, brandId));
  if (!brand) throw new ConnectError("That brand wasn't found.");
  const account: AccountInfo = {
    id: source.id,
    name: source.name,
    timeZone: brand.reportingTimeZone,
    currency: null,
  };
  return reauthOnRefusal(deps, loginId, () =>
    checkAndSave(deps, setup, { brandId, loginId, credentials, account, config: config.data }),
  );
}

/** Runs `fn` with the saved login's fresh credentials; a refusal marks the login for sign-in. */
export async function withLogin<T>(
  deps: ConnectDeps,
  setup: ProviderSetup,
  loginId: string,
  fn: (ctx: AccountContext<unknown>) => Promise<T>,
): Promise<T> {
  const credentials = await loginCredentials(deps, setup, loginId);
  return reauthOnRefusal(deps, loginId, () => fn(accountContext(deps, credentials)));
}

async function checkAndSave(
  deps: ConnectDeps,
  setup: ProviderSetup,
  c: {
    brandId: string;
    loginId: string;
    credentials: unknown;
    account: AccountInfo;
    config: unknown;
  },
): Promise<string> {
  const { connector } = setup;
  const { brandId, loginId, account } = c;
  const ctx: ConnectorContext<unknown, unknown> = {
    ...accountContext(deps, c.credentials),
    connectionId: "new",
    loginId,
    config: c.config,
    accountTimeZone: account.timeZone ?? "UTC",
  };
  const described = (await describeConnectedAccount(connector, ctx)) ?? account;
  const zone = described.timeZone ?? account.timeZone;
  const checked = await connector.check({ ...ctx, accountTimeZone: zone ?? "UTC" });
  if (!checked.ok) throw new ConnectError(`${setup.name} said: ${checked.reason}`);
  // A named source keeps the name the person saw; a listed account takes the platform's.
  const name = setup.source ? account.name : described.name;
  return deps.write(async (tx) => {
    // The login can be removed while the platform calls above run (removing a connection can
    // take its logins). Held from here, so that waits; gone already, nothing is saved.
    if (!(await holdLogin(tx, loginId))) {
      throw new ConnectError("That login was removed meanwhile. Sign in again to connect it.");
    }
    const connectionId = await saveConnection(tx, deps.workspaceId, {
      brandId,
      provider: setup.id,
      externalAccountId: account.id,
      name,
      config: c.config as Record<string, unknown>,
      accountTimeZone: zone,
      accountCurrency: described.currency ?? account.currency,
      // A remapped source reads its whole history again under the new mapping.
      resyncOnConfigChange: setup.source !== undefined,
    });
    await linkLogin(tx, deps.workspaceId, connectionId, loginId);
    return connectionId;
  });
}

/** What to tell the person when a step fails. Platform details go to the log, not the page. */
export function failureMessage(error: unknown, platform: string): string {
  if (error instanceof ConnectError) return error.message;
  if (error instanceof ConnectionRemovingError) {
    return "This account was removed from the brand a moment ago, and its old data is still being deleted. Try again in a few minutes.";
  }
  if (error instanceof MasterKeyError) {
    return "Backcast can't store credentials yet: the server has no master key (BACKCAST_MASTER_KEY). Ask whoever runs this install to set one.";
  }
  if (error instanceof ReauthRequiredError) {
    return `${platform} refused these credentials. Check them, or sign in again, and try again.`;
  }
  if (error instanceof AccessDeniedError) {
    return `These credentials work, but ${platform} won't let them read that account.`;
  }
  if (error instanceof RateLimitedError || error instanceof QuotaExhaustedError) {
    return `${platform} is limiting requests right now. Try again in a few minutes.`;
  }
  if (error instanceof TransientError) return `${platform} didn't answer. Try again in a minute.`;
  if (error instanceof PermanentError) {
    return `${platform} turned the request down. Check the credentials and the app they belong to.`;
  }
  return `Something went wrong connecting to ${platform}. Try again.`;
}
