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
  type DiscoveredAccounts,
  freshCredentials,
  loginIdentity,
  PermanentError,
  PICKS_CONFIG_KEY,
  QuotaExhaustedError,
  RateLimitedError,
  ReauthRequiredError,
  streamsToReset,
  TransientError,
} from "@backcast/connectors-sdk";
import { ACCESS_LEVELS_URL, CloudProjectNotApprovedError } from "@backcast/connector-google-ads";
import { UnregisteredProjectError } from "@backcast/connector-merchant-center";
import { ShopifyClientCredentialsError } from "@backcast/connector-shopify";
import {
  adoptShopifyLogin,
  ConnectionRemovingError,
  credentialStore,
  getBrand,
  getLogin,
  getSeoCompetitors,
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
  /** An optional field that must be filled in when this other one is. */
  requiredWith?: string;
  /**
   * One of two ways to give credentials: "main" fields are required unless the "older" ones are
   * filled in instead, which the form keeps behind a disclosure (a Shopify token from an app made
   * in the store's admin before 2026).
   */
  choice?: "main" | "older";
}

export interface ProviderSetup {
  id: string;
  name: string;
  connector: ConnectorDefinition<unknown, unknown>;
  /** Where to get the credentials, in a sentence. */
  pasteHelp: string;
  fields: readonly CredentialField[];
  /**
   * The pasted credentials hold no access token (a refresh token, or an app's client ID and
   * secret): trade them for one first. A function decides from what was pasted.
   */
  refreshFirst?: boolean | ((pasted: Record<string, string>) => boolean);
  /** What the disclosure holding the "older" fields says, where a setup has them. */
  olderChoice?: string;
  /**
   * The connection's days are the brand's reporting days, whatever zone the platform account is
   * set to (HubSpot, ADR 0022). Taken when connecting.
   */
  brandZone?: boolean;
  /**
   * The platform reports amounts in whichever currency it's asked for (Criteo): the brand's
   * reporting currency goes in the connection's config as `currency`. Taken when connecting.
   */
  brandCurrency?: boolean;
  /**
   * The connection reads the competitor domains saved on the brand (ADR 0022, settled answer 6):
   * they go in the config as `competitors`, taken when connecting and whenever the brand's list
   * changes. Semrush.
   */
  brandCompetitors?: boolean;
  /** What to know before picking accounts, such as what each one costs to read. */
  pickHelp?: string;
  /** The connection's config for an account the login lists. */
  configFor(account: AccountInfo): Record<string, unknown>;
  /** Config keys a person sets on the connection afterwards, kept when it's connected again. */
  keepConfig?: readonly string[];
  /**
   * The login lists no accounts: the person names what to read and maps it after signing in,
   * instead of picking from a list. "table": a spreadsheet's tab or a file's columns. "request":
   * an HTTP request built and tested in its own wizard (ADR 0027), with a login form of its own.
   */
  source?: "table" | "request";
  /** The saved login's name, from what was pasted (never a secret), for a source-named login. */
  loginLabel?: (pasted: Record<string, string>) => string;
  /** Why a login can list no accounts here, and what to do about it, in a sentence or two. */
  emptyHelp: string;
  /**
   * When pasted credentials stop working, for a platform whose pasted tokens expire and can't be
   * refreshed (Recharge, ADR 0048): recorded with the login, so its connections show the date and
   * warn a week before. Null when the token never expires.
   */
  tokenExpiry?: (ctx: AccountContext<unknown>) => Promise<string | null>;
  /**
   * How to set an account's time zone on the platform, shown on a connection whose days are in
   * another zone than the brand's (ADR 0028). Absent where the zone can't be changed.
   */
  zoneHelp?: string;
  /**
   * Typing an account's ID by hand, for one the platform doesn't list. Absent where a login
   * reaches exactly one account (a shop token, an API key).
   */
  typedId?: TypedId;
}

export interface TypedId {
  label: string;
  /** What the ID looks like and where to find it. */
  help: string;
  /** Tidies what people paste (after trimming) into the ID the connection's config stores. */
  normalize?: (value: string) => string;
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
  /**
   * In e2e runs only, a login for a connection that has none (the demo's, which `http`'s stand-in
   * answers): its credentials, never stored, and the config a sync of it reads. See
   * `e2eDemoLogin` in lib/e2e-google.ts.
   */
  standInLogin?: (
    provider: string,
    externalAccountId: string | undefined,
  ) => { credentials: Record<string, string>; config: Record<string, string> } | null;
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
  const read = (field: CredentialField) => {
    const value = form[field.name];
    const trimmed = typeof value === "string" ? value.trim() : "";
    return trimmed && field.normalize ? field.normalize(trimmed) : trimmed;
  };
  // The main way whenever all its fields are filled in, so a value left in the closed disclosure
  // (or put there by a password manager) never wins over what the person can see. Otherwise the
  // older way, when any of its fields is filled in.
  const mainFilled = setup.fields.every(
    (f) => f.choice !== "main" || f.optional === true || read(f) !== "",
  );
  const older = !mainFilled && setup.fields.some((f) => f.choice === "older" && read(f) !== "");
  for (const field of setup.fields) {
    if (field.choice !== undefined && (field.choice === "older") !== older) continue;
    const text = read(field);
    if (text) out[field.name] = text;
    else if (!field.optional) throw new ConnectError(`${field.label} is required.`);
  }
  for (const field of setup.fields) {
    const other = setup.fields.find((f) => f.name === field.requiredWith);
    if (other && out[other.name] && !out[field.name]) {
      throw new ConnectError(`${field.label} is required with ${other.label.toLowerCase()}.`);
    }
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
  const first =
    typeof setup.refreshFirst === "function" ? setup.refreshFirst(pasted) : setup.refreshFirst;
  if (first && connector.refresh) {
    // A pasted field the schema refuses (a shop that isn't a domain) is named before the platform
    // is asked; the access token the refresh will add is stood in for.
    const early = connector.credentialsSchema.safeParse({ ...pasted, accessToken: "pending" });
    const named = early.success
      ? null
      : fieldLabel(setup.fields, early.error.issues[0]?.path ?? []);
    if (named) {
      throw new ConnectError(
        `${named} isn't in the form ${setup.name} uses. Check it and try again.`,
      );
    }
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
 * The accounts new credentials reach. Where accounts can be typed by hand and the platform has
 * already said who the credentials belong to, a list it refuses to give (an API that's off, a
 * missing permission on listing alone) is no list rather than a failure: the login is still saved,
 * and the person types the account's ID, which the connector checks on its own.
 */
async function listOrTypeLater(
  deps: ConnectDeps,
  setup: ProviderSetup,
  ctx: AccountContext<unknown>,
  identity: string | null,
): Promise<AccountInfo[]> {
  try {
    return (await discoverAccounts(setup.connector, ctx)).accounts;
  } catch (error) {
    // A Google Cloud project with only Test access can't read any production account, typed or
    // listed, so that's said now rather than after an ID is typed.
    const listingOnly =
      (error instanceof AccessDeniedError || error instanceof PermanentError) &&
      !(error instanceof CloudProjectNotApprovedError);
    if (!setup.typedId || identity === null || !listingOnly) throw error;
    deps.log("listing accounts failed; the login is saved for typed IDs", {
      provider: setup.id,
      error: error.name,
    });
    return [];
  }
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
  opts: {
    grantedTo?: string;
    /** When a sign-in's access token expires, where it does (Shopify's expiring tokens). */
    expiresAt?: string | null;
    /** The scopes a sign-in granted, as the platform listed them, recorded on the login. */
    grantedScopes?: readonly string[];
  } = {},
): Promise<string> {
  // The role first: a refresh may spend the pasted token, so don't make one for nothing.
  await deps.write(async () => undefined);
  // `grantedTo`: the client id of the app a sign-in granted the token to, kept with Shopify's
  // credentials so its shop/redact finds them, and its refresh finds the app's secret. Not part of
  // the fingerprint below, so signing in again still finds the same login, and records the app on
  // one made before it was kept.
  const usable = await usableCredentials(
    deps,
    setup,
    opts.grantedTo ? { ...pasted, clientId: opts.grantedTo } : pasted,
  );
  const stored =
    opts.expiresAt === undefined || usable.expiresAt !== null
      ? usable
      : { ...usable, expiresAt: opts.expiresAt };
  // A Shopify sign-in's tokens are new every time: the login is the app's grant on the shop.
  const expiringShop =
    setup.id === "shopify" && opts.grantedTo !== undefined && pasted.refreshToken !== undefined
      ? { shop: pasted.shop ?? "", clientId: opts.grantedTo }
      : null;
  // A pasted app's client ID and secret: the login is the app on the shop, so pasting a rotated
  // secret updates it rather than leaving its connections on the old one. The secret still has to
  // pass the grant above. Keyed apart from a sign-in through the same app.
  const pastedApp =
    setup.id === "shopify" && pasted.clientSecret !== undefined && pasted.refreshToken === undefined
      ? { shop: pasted.shop ?? "", clientId: pasted.clientId ?? "", way: "client_credentials" }
      : null;
  const ctx = accountContext(deps, stored.credentials);
  // A pasted token made to expire (Recharge): its date goes with the login. Only for a connector
  // that can't refresh, whose stored expiry nothing else reads.
  const expiring =
    setup.tokenExpiry && !setup.connector.refresh
      ? { ...stored, expiresAt: await setup.tokenExpiry(ctx) }
      : stored;
  const identity = await loginIdentity(setup.connector, ctx);
  let label = setup.loginLabel?.(pasted) ?? `${setup.name} login`;
  // A Klaviyo app's install on one account: its tokens are new at every sign-in, so the login is
  // the app on the account, and signing in again updates it rather than adding another.
  let appInstall: { clientId: string; account: string } | null = null;
  if (!setup.source) {
    const accounts = await listOrTypeLater(deps, setup, ctx, identity);
    if (accounts.length === 0 && !setup.typedId) {
      throw new ConnectError(`These credentials work, but reach no ${setup.name} accounts.`);
    }
    if (accounts.length === 1 && accounts[0]) label = accounts[0].name;
    if (
      setup.id === "klaviyo" &&
      pasted.refreshToken !== undefined &&
      accounts.length === 1 &&
      accounts[0]
    ) {
      appInstall = { clientId: pasted.clientId ?? "", account: accounts[0].id };
    }
  }
  return deps.write(async (tx) => {
    const identityKey =
      identity ??
      // What was pasted, not what a refresh returned, so the same paste always matches.
      (await deps.vault.fingerprint(
        tx,
        stableJson(expiringShop ?? pastedApp ?? appInstall ?? pasted),
        setup.id,
      ));
    // Signing in again moves a login made before expiring tokens onto this one: its connections
    // keep it, now with a token that refreshes.
    if (expiringShop) await adoptShopifyLogin(tx, deps.vault, { ...expiringShop, identityKey });
    return saveLogin(tx, deps.vault, deps.workspaceId, {
      provider: setup.id,
      label,
      identityKey,
      stored: expiring,
      grantedScopes: opts.grantedScopes ?? null,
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
  return (await loginDiscovery(deps, setup, loginId)).accounts;
}

/** As `loginAccounts`, with the accounts the platform listed that Backcast had to leave out. */
export async function loginDiscovery(
  deps: ConnectDeps,
  setup: ProviderSetup,
  loginId: string,
): Promise<DiscoveredAccounts> {
  const credentials = await loginCredentials(deps, setup, loginId);
  const ctx = accountContext(deps, credentials);
  return reauthOnRefusal(deps, loginId, () => discoverAccounts(setup.connector, ctx));
}

/** One account's outcome when several are connected at once. */
export type ConnectOutcome =
  | { accountId: string; name: string; connectionId: string }
  | { accountId: string; name: string; error: unknown };

/** Most accounts one submission connects. */
export const MAX_ACCOUNTS = 50;

/** Accounts checked with the platform at once: few, since one login's budget serves them all. */
const AT_ONCE = 2;

/**
 * The ID a person typed, tidied as the provider says. A ConnectError when it's empty or the
 * provider takes no typed IDs.
 */
export function typedAccountId(setup: ProviderSetup, value: string): string {
  if (!setup.typedId) throw new ConnectError(`${setup.name} accounts can't be typed in.`);
  const trimmed = value.trim();
  const id = trimmed && setup.typedId.normalize ? setup.typedId.normalize(trimmed) : trimmed;
  if (!id) throw new ConnectError(`${setup.typedId.label} is required.`);
  return id;
}

/**
 * Connects several of the login's accounts to the brand, each as its own connection, and says how
 * each went: one failing doesn't stop the rest. The login's credentials are read and its accounts
 * listed once for all of them.
 *
 * `typed`: the IDs were typed by hand, so they needn't be on the platform's list (which can miss
 * an account, or be unavailable when an API is off). The connector's own account check proves
 * each one instead: it must describe the account and pass `check` before anything is saved.
 */
export async function connectAccounts(
  deps: ConnectDeps,
  setup: ProviderSetup,
  brandId: string,
  loginId: string,
  accountIds: readonly string[],
  opts: { typed?: boolean } = {},
): Promise<ConnectOutcome[]> {
  const ids = [...new Set(accountIds)];
  if (ids.length === 0) throw new ConnectError("Pick an account to connect.");
  if (ids.length > MAX_ACCOUNTS) {
    throw new ConnectError(`Pick at most ${MAX_ACCOUNTS} accounts at a time.`);
  }
  const credentials = await loginCredentials(deps, setup, loginId);
  const listed = opts.typed
    ? []
    : (
        await reauthOnRefusal(deps, loginId, () =>
          discoverAccounts(setup.connector, accountContext(deps, credentials)),
        )
      ).accounts;
  const outcomes: ConnectOutcome[] = [];
  for (let i = 0; i < ids.length; i += AT_ONCE) {
    const batch = ids.slice(i, i + AT_ONCE).map(async (id): Promise<ConnectOutcome> => {
      const account: AccountInfo | undefined = opts.typed
        ? { id, name: id, timeZone: null, currency: null }
        : listed.find((a) => a.id === id);
      try {
        if (!account) throw new ConnectError("This login doesn't reach that account any more.");
        const done = await connectOne(deps, setup, brandId, loginId, credentials, account, {
          typed: opts.typed === true,
        });
        return { accountId: id, name: done.name, connectionId: done.id };
      } catch (error) {
        return { accountId: id, name: account?.name ?? id, error };
      }
    });
    outcomes.push(...(await Promise.all(batch)));
  }
  return outcomes;
}

/** As `connectAccounts`, for one listed account: returns its connection's id, or throws. */
export async function connectAccount(
  deps: ConnectDeps,
  setup: ProviderSetup,
  brandId: string,
  loginId: string,
  accountId: string,
): Promise<string> {
  const [outcome] = await connectAccounts(deps, setup, brandId, loginId, [accountId]);
  if (!outcome) throw new ConnectError("Pick an account to connect.");
  if ("error" in outcome) throw outcome.error;
  return outcome.connectionId;
}

/**
 * Connects one account to the brand: records its zone and currency, runs the connector's check,
 * then saves the connection (or refreshes the brand's existing one for the account) and links the
 * login to it.
 */
async function connectOne(
  deps: ConnectDeps,
  setup: ProviderSetup,
  brandId: string,
  loginId: string,
  credentials: unknown,
  account: AccountInfo,
  opts: { typed: boolean; resolved?: boolean },
): Promise<{ id: string; name: string }> {
  const { connector } = setup;
  const currency = setup.brandCurrency ? await brandReportingCurrency(deps, brandId) : null;
  const own = setup.configFor(account);
  const competitors = setup.brandCompetitors
    ? (await deps.write((tx) => getSeoCompetitors(tx, brandId))).filter((d) => d !== own.domain)
    : null;
  const config = connector.configSchema.safeParse({
    ...own,
    ...(currency ? { currency } : {}),
    ...(competitors ? { competitors } : {}),
  });
  if (!config.success) {
    throw new ConnectError(
      opts.typed && setup.typedId
        ? `That isn't a ${setup.name} ${setup.typedId.label.toLowerCase()}. ${setup.typedId.help}`
        : `${setup.name} listed an account Backcast can't use.`,
    );
  }
  const c = { brandId, loginId, credentials, account, config: config.data };
  // Not `reauthOnRefusal`: a platform can word one account's refusal as the login's (Meta's
  // ads_read errors), and a mistyped ID mustn't stop every connection the login serves.
  const described = await describeConnectedAccount(connector, await connectContext(deps, c));
  // A typed ID is only as good as the platform's word for it: with no description, refuse it.
  if (!described && opts.typed) {
    throw new ConnectError(`${setup.name} accounts can't be typed in.`);
  }
  // A typed ID is saved as the platform names the account, so typing it another way can't make a
  // second connection to the same account.
  if (opts.typed && described && described.id !== account.id) {
    if (opts.resolved) throw new ConnectError(`${setup.name} named that account two ways.`);
    return connectOne(deps, setup, brandId, loginId, credentials, described, {
      ...opts,
      resolved: true,
    });
  }
  return checkAndSave(deps, setup, { ...c, described });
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
  const saved = await reauthOnRefusal(deps, loginId, () =>
    checkAndSave(deps, setup, { brandId, loginId, credentials, account, config: config.data }),
  );
  return saved.id;
}

/** The brand's reporting zone, for a provider whose days are the brand's. */
async function brandReportingZone(deps: ConnectDeps, brandId: string): Promise<string> {
  const brand = await deps.write((tx) => getBrand(tx, brandId));
  if (!brand) throw new ConnectError("That brand wasn't found.");
  return brand.reportingTimeZone;
}

async function brandReportingCurrency(deps: ConnectDeps, brandId: string): Promise<string> {
  const brand = await deps.write((tx) => getBrand(tx, brandId));
  if (!brand) throw new ConnectError("That brand wasn't found.");
  return brand.reportingCurrency;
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

/**
 * Runs `fn` as a sync would reach a connected account: through the first of its working logins,
 * with its config, zone and the workspace's pseudonymizer (ADR 0044: catalog reads and checks of
 * picked fields). Credentials stay on the server; a refused login is marked for sign-in.
 */
export async function withConnection<T>(
  deps: ConnectDeps,
  setup: ProviderSetup,
  connection: {
    id: string;
    config: Record<string, unknown>;
    accountTimeZone: string | null;
    loginIds: readonly string[];
    externalAccountId?: string;
  },
  fn: (ctx: ConnectorContext<unknown, unknown>) => Promise<T>,
): Promise<T> {
  const [loginId] = connection.loginIds;
  const standIn = loginId
    ? null
    : (deps.standInLogin?.(setup.id, connection.externalAccountId) ?? null);
  if (!loginId && !standIn) {
    throw new ConnectError(`No working ${setup.name} login reaches this account. Sign in again.`);
  }
  const config = setup.connector.configSchema.safeParse(
    standIn ? { ...connection.config, ...standIn.config } : connection.config,
  );
  if (!config.success) throw new ConnectError(`Backcast can't read this ${setup.name} connection.`);
  const pseudonymize = await deps.write((tx) => deps.vault.pseudonymizer(tx));
  const context = (credentials: unknown, id: string) => ({
    ...accountContext(deps, credentials),
    connectionId: connection.id,
    loginId: id,
    config: config.data,
    accountTimeZone: connection.accountTimeZone ?? "UTC",
    pseudonymize,
  });
  if (loginId) {
    const credentials = await loginCredentials(deps, setup, loginId);
    return reauthOnRefusal(deps, loginId, () => fn(context(credentials, loginId)));
  }
  // An e2e stand-in: refreshed as a stored login is, through `http`, and never stored or marked.
  const stored = standIn?.credentials ?? {};
  const refresh = setup.connector.refresh;
  const credentials = refresh
    ? (
        await refresh({
          credentials: stored,
          loginId: "e2e-stand-in",
          http: deps.http,
          log: deps.log,
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
      ).credentials
    : stored;
  return fn(context(credentials, "e2e-stand-in"));
}

interface Checkable {
  brandId: string;
  loginId: string;
  credentials: unknown;
  account: AccountInfo;
  config: unknown;
}

async function connectContext(
  deps: ConnectDeps,
  c: Checkable,
): Promise<ConnectorContext<unknown, unknown>> {
  return {
    ...accountContext(deps, c.credentials),
    connectionId: "new",
    loginId: c.loginId,
    config: c.config,
    accountTimeZone: c.account.timeZone ?? "UTC",
    // The workspace's own, as a sync gets (ADR 0034), so a check sees what a sync would.
    pseudonymize: await deps.write((tx) => deps.vault.pseudonymizer(tx)),
  };
}

/**
 * Describes the account (unless `described` already did), runs the connector's check, then saves
 * the connection and links the login. Returns the connection's id and the name it was saved under.
 */
async function checkAndSave(
  deps: ConnectDeps,
  setup: ProviderSetup,
  c: Checkable & { described?: AccountInfo | null },
): Promise<{ id: string; name: string }> {
  const { connector } = setup;
  const { brandId, loginId, account } = c;
  const ctx = await connectContext(deps, c);
  const found =
    (c.described === undefined ? await describeConnectedAccount(connector, ctx) : c.described) ??
    account;
  const zone = setup.brandZone
    ? await brandReportingZone(deps, brandId)
    : (found.timeZone ?? account.timeZone);
  const checked = await connector.check({ ...ctx, accountTimeZone: zone ?? "UTC" });
  if (!checked.ok) throw new ConnectError(`${setup.name} said: ${checked.reason}`);
  // A named source keeps the name the person saw; a listed account takes the platform's.
  const name = setup.source ? account.name : found.name;
  const id = await deps.write(async (tx) => {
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
      accountCurrency: found.currency ?? account.currency,
      // A remapped source reads its whole history again under the new mapping: the streams
      // reading what changed.
      resyncOnConfigChange: setup.source !== undefined,
      resetStreams: (before, after) => streamsToReset(connector, before, after),
      // The fields a team picked (ADR 0044) stay when the account is connected again.
      keepConfig: [...(setup.keepConfig ?? []), PICKS_CONFIG_KEY],
    });
    await linkLogin(tx, deps.workspaceId, connectionId, loginId);
    return connectionId;
  });
  return { id, name };
}

/**
 * Which fixed outcome a sign-in that failed after the platform's grant goes back with (the words
 * are OAUTH_OUTCOMES', in lib/oauth-copy.ts). Only "failed" is worth logging.
 */
export function signInFailure(error: unknown): "noaccounts" | "testaccess" | "failed" {
  // The account reaches nothing Backcast can connect.
  if (error instanceof ConnectError) return "noaccounts";
  // The Google client's Cloud project can't read real Google Ads accounts yet.
  if (error instanceof CloudProjectNotApprovedError) return "testaccess";
  return "failed";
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
  if (error instanceof ShopifyClientCredentialsError) {
    return "Shopify won't give this app a token for the store. Check the client ID and secret, that the app is installed on the store, and that the app and the store are in the same Shopify organization: Shopify allows client credentials only there. For a store in another organization, sign in with Shopify instead.";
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
  if (error instanceof UnregisteredProjectError) {
    return "This Google client's Cloud project isn't registered with the Merchant API yet. Register it once, as the Merchant Center connector's docs describe, then try again in five minutes.";
  }
  if (error instanceof CloudProjectNotApprovedError) {
    return `The Google Cloud project that owns this Google client has only Test access to the Google Ads API, which can't read production accounts. Give the project Explorer, Basic or Standard access, then try again: ${ACCESS_LEVELS_URL}`;
  }
  if (error instanceof PermanentError) {
    return `${platform} turned the request down. Check the credentials and the app they belong to.`;
  }
  return `Something went wrong connecting to ${platform}. Try again.`;
}
