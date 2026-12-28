import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { issueSetupCode } from "@backcast/db";
import pg from "pg";
import { DEMO_WORKSPACE_ID } from "./fixtures.ts";
import { E2E_USER } from "./support.ts";

/** Slugs of the workspaces the create specs make start with this, so they can be removed. */
export const CREATED_PREFIX = "e2e-";

/**
 * Deletes the workspaces earlier create specs made, so the e2e user is back to the demo workspace
 * alone, which the other specs expect. Only workspaces the e2e user belongs to and whose slug
 * starts with the prefix; their brands and memberships go with them.
 */
export async function removeCreatedWorkspaces(): Promise<void> {
  const done = await asSystem((client) =>
    client.query(
      `delete from workspaces w
        where w.slug like $1
          and exists (select 1 from memberships m join users u on u.id = m.user_id
                       where m.workspace_id = w.id and u.email = $2)`,
      [`${CREATED_PREFIX}%`, E2E_USER.email],
    ),
  );
  if (!done) console.warn("DATABASE_SYSTEM_URL is not set: workspaces from create specs stay");
}

/**
 * Makes a workspace the e2e user belongs to as a member only, for the spec on what members can't
 * do (the demo won't serve: other specs raise the user to admin there). Returns its slug, or null
 * when there's no DATABASE_SYSTEM_URL to make it with.
 */
export async function makeMemberWorkspace(name: string): Promise<string | null> {
  const id = randomUUID();
  const slug = `${CREATED_PREFIX}${name}`;
  const done = await asSystem(async (client) => {
    await client.query("begin");
    await client.query("insert into workspaces (id, name, slug) values ($1, 'Member only', $2)", [
      id,
      slug,
    ]);
    await client.query(
      `insert into memberships (workspace_id, user_id, role)
       select $1, id, 'member' from users where email = $2`,
      [id, E2E_USER.email],
    );
    await client.query("commit");
  });
  return done ? slug : null;
}

/**
 * Makes a workspace the e2e user owns, for what only owners and admins see. Its slug, or null
 * when there's no DATABASE_SYSTEM_URL to make it with.
 */
export async function makeOwnedWorkspace(name: string): Promise<string | null> {
  const id = randomUUID();
  const slug = `${CREATED_PREFIX}${name}`;
  const done = await asSystem(async (client) => {
    await client.query("begin");
    await client.query("insert into workspaces (id, name, slug) values ($1, 'Owned', $2)", [
      id,
      slug,
    ]);
    await client.query(
      `insert into memberships (workspace_id, user_id, role)
       select $1, id, 'owner' from users where email = $2`,
      [id, E2E_USER.email],
    );
    await client.query("commit");
  });
  return done ? slug : null;
}

/**
 * Writes what the worker's update check would have found (migration 0058), or with null removes
 * it. False when there's no system database URL.
 */
export async function setReleaseCheck(
  check: { latest: string; security: string | null } | null,
): Promise<boolean> {
  return asSystem(async (client) => {
    await client.query("delete from release_check");
    if (check) {
      await client.query(
        `insert into release_check (checked_at, latest_version, security_version)
         values (now(), $1, $2)`,
        [check.latest, check.security],
      );
    }
  });
}

/**
 * Holds a lock on the update check's row, so the phone and desktop runs of a spec that writes it
 * take turns. Returns what lets go, or null when there's no system database URL.
 */
export async function lockReleaseCheck(): Promise<(() => Promise<void>) | null> {
  const url = systemUrl();
  if (!url) return null;
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  await client.query("select pg_advisory_lock(hashtext('e2e:release_check'))");
  return async () => {
    await client.end();
  };
}

/**
 * Like makeMemberWorkspace, with one brand in it. The e2e user is only a member. Null when there's
 * no system database URL to write with.
 */
export async function makeMemberBrand(
  name: string,
): Promise<{ slug: string; brandId: string } | null> {
  const slug = await makeMemberWorkspace(name);
  if (!slug) return null;
  const brandId = randomUUID();
  const done = await asSystem((client) =>
    client.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       select id, $2, 'Member brand', 'UTC', 'USD' from workspaces where slug = $1`,
      [slug, brandId],
    ),
  );
  return done ? { slug, brandId } : null;
}

/**
 * Like makeMemberWorkspace, with these brands in it, and an archived one the e2e user can't open
 * any more. Null when there's no system database URL to write with.
 */
export async function makeMemberBrands(
  name: string,
  brands: readonly string[],
  archived: string,
): Promise<{ slug: string; ids: Record<string, string> } | null> {
  const slug = await makeMemberWorkspace(name);
  if (!slug) return null;
  const ids = Object.fromEntries([...brands, archived].map((b) => [b, randomUUID()]));
  const done = await asSystem(async (client) => {
    for (const [brand, id] of Object.entries(ids)) {
      await client.query(
        `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency, archived_at)
         select id, $2, $3, 'UTC', 'USD', $4 from workspaces where slug = $1`,
        [slug, id, brand, brand === archived ? new Date() : null],
      );
    }
  });
  return done ? { slug, ids } : null;
}

// New for each run: the app counts verification emails per address for an hour, so a run that
// reused an address against the same app would find its emails used up.
const VERIFY_RUN = randomBytes(4).toString("hex");

/** The address and workspace the email verification spec signs up with, one per project and run. */
export function verifyFixture(project: string) {
  return {
    email: `e2e-verify-${project}-${VERIFY_RUN}@example.com`,
    slug: `${CREATED_PREFIX}verify-${project}-${VERIFY_RUN}`,
  };
}

/**
 * Clears what an earlier run of the verification spec left (its account and its workspace), then
 * makes the workspace again with an open invitation for the project's address. Returns the
 * invitation's token, or null when there's no DATABASE_SYSTEM_URL to write with.
 */
export async function addVerifyInvitation(project: string): Promise<string | null> {
  await removeVerifyFixture(project);
  const { email, slug } = verifyFixture(project);
  const token = randomBytes(32).toString("base64url");
  const done = await asSystem(async (client) => {
    const id = randomUUID();
    await client.query("begin");
    await client.query("insert into workspaces (id, name, slug) values ($1, 'Verify', $2)", [
      id,
      slug,
    ]);
    await client.query(
      `insert into invitations (workspace_id, id, email, role, token_hash, expires_at)
       values ($1, gen_random_uuid(), $2, 'member', $3, now() + interval '1 day')`,
      [id, email, createHash("sha256").update(token).digest("hex")],
    );
    await client.query("commit");
  });
  return done ? token : null;
}

/**
 * Deletes this run's verification account and workspace. Only this run's: another run against
 * the same database may be using its own.
 */
export async function removeVerifyFixture(project: string): Promise<void> {
  const { email, slug } = verifyFixture(project);
  await asSystem(async (client) => {
    await client.query("delete from workspaces where slug = $1", [slug]);
    await client.query("delete from users where email = $1", [email]);
  });
}

function systemUrl(): string | undefined {
  const envFile = fileURLToPath(new URL("../.env.local", import.meta.url));
  const base = process.env.E2E_BASE_URL;
  const local = !base || ["localhost", "127.0.0.1"].includes(new URL(base).hostname);
  if (!process.env.DATABASE_SYSTEM_URL && local && existsSync(envFile)) {
    process.loadEnvFile(envFile);
  }
  return process.env.DATABASE_SYSTEM_URL;
}

/**
 * Runs `fn` as backcast_system, with DATABASE_SYSTEM_URL: from the environment (CI), else
 * apps/web/.env.local when the app under test is on this machine (a server elsewhere has a
 * database .env.local doesn't describe). False, without running `fn`, when there's no URL.
 */
/**
 * Makes one session look an hour old, so deleting a workspace asks to sign in again (ADR 0039).
 * `cookie` is the session cookie's value (the token, a dot, its signature): only that session, so
 * a spec running beside it keeps its own. False when there's no system URL.
 */
export async function ageSession(cookie: string): Promise<boolean> {
  const token = decodeURIComponent(cookie).split(".")[0] ?? "";
  return asSystem(async (client) => {
    const { rowCount } = await client.query(
      `update sessions set created_at = created_at - interval '1 hour' where token = $1`,
      [token],
    );
    if (rowCount !== 1) throw new Error("no session has that cookie's token");
  });
}

/** One query as backcast_system, which sees every workspace. */
export async function systemQuery<R extends pg.QueryResultRow>(
  text: string,
  values: unknown[],
): Promise<pg.QueryResult<R>> {
  let result: pg.QueryResult<R> | undefined;
  await asSystem(async (client) => {
    result = await client.query<R>(text, values);
  });
  if (!result) throw new Error("DATABASE_SYSTEM_URL must be set for this check");
  return result;
}

async function asSystem(fn: (client: pg.Client) => Promise<unknown>): Promise<boolean> {
  const url = systemUrl();
  if (!url) return false;
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await fn(client);
    return true;
  } finally {
    await client.end();
  }
}

/**
 * Gives a brand a GA4 connection in reports that recorded these key events on 2026-11-20, inside
 * the 90 days its settings look back from the e2e clock. False when there's no system URL.
 */
export async function seedKeyEvents(brandId: string, names: readonly string[]): Promise<boolean> {
  return asSystem(async (client) => {
    const connectionId = randomUUID();
    await client.query(
      `insert into connections
         (workspace_id, id, brand_id, provider, external_account_id, name, enabled, in_reports)
       select workspace_id, $2, id, 'ga4', 'properties/e2e', 'E2E analytics', true, true
       from brands where id = $1`,
      [brandId, connectionId],
    );
    for (const [i, name] of names.entries()) {
      await client.query(
        `insert into wh.web_key_event_daily
           (workspace_id, connection_id, date, channel_group, event_name, source_tz, key_events, run_id)
         select workspace_id, $2, '2026-11-20', 'Direct', $3, 'UTC', $4, $5
         from brands where id = $1`,
        [brandId, connectionId, name, 10 * (names.length - i), randomUUID()],
      );
    }
  });
}

/** The demo members the last-active spec adds, one pair per Playwright project. */
export function activityFixture(project: string) {
  return {
    recent: { email: `e2e-active-${project}@example.com`, name: `Avery Active (${project})` },
    never: { email: `e2e-never-${project}@example.com`, name: `Noor New (${project})` },
  };
}

/**
 * Adds two members to the demo workspace: one last active three days ago, one not yet. Removes any
 * an earlier run left first. False when there's no DATABASE_SYSTEM_URL to write with.
 */
export async function addActivityFixture(project: string): Promise<boolean> {
  await removeActivityFixture(project);
  const { recent, never } = activityFixture(project);
  return asSystem(async (client) => {
    for (const [person, at] of [
      [recent, "now() - interval '3 days 2 hours'"],
      [never, "null"],
    ] as const) {
      const id = randomUUID();
      await client.query("insert into users (id, email, name) values ($1, $2, $3)", [
        id,
        person.email,
        person.name,
      ]);
      await client.query(
        `insert into memberships (workspace_id, user_id, role, last_active_at)
         values ($1, $2, 'member', ${at})`,
        [DEMO_WORKSPACE_ID, id],
      );
    }
  });
}

/** Removes the last-active spec's members, their memberships with them. */
export async function removeActivityFixture(project: string): Promise<void> {
  const { recent, never } = activityFixture(project);
  await asSystem((client) =>
    client.query("delete from users where email = any($1)", [[recent.email, never.email]]),
  );
}

/** The person the walkthrough spec signs up as, new to Backcast, one per project and run. */
export function walkthroughFixture(project: string) {
  return { email: `e2e-walk-${project}-${VERIFY_RUN}@example.com`, name: "Wren Walker" };
}

/**
 * An invitation into the demo workspace, as a member, for the walkthrough spec's newcomer.
 * Returns its token, or null when there's no DATABASE_SYSTEM_URL to write with.
 */
export async function addWalkthroughInvitation(project: string): Promise<string | null> {
  await removeWalkthroughFixture(project);
  const { email } = walkthroughFixture(project);
  const token = randomBytes(32).toString("base64url");
  const done = await asSystem((client) =>
    client.query(
      `insert into invitations (workspace_id, id, email, role, token_hash, expires_at)
       values ($1, gen_random_uuid(), $2, 'member', $3, now() + interval '1 day')`,
      [DEMO_WORKSPACE_ID, email, createHash("sha256").update(token).digest("hex")],
    ),
  );
  return done ? token : null;
}

/** Removes the walkthrough spec's newcomer, their membership and invitation with them. */
export async function removeWalkthroughFixture(project: string): Promise<void> {
  const { email } = walkthroughFixture(project);
  await asSystem(async (client) => {
    await client.query("delete from invitations where workspace_id = $1 and email = $2", [
      DEMO_WORKSPACE_ID,
      email,
    ]);
    await client.query("delete from users where email = $1", [email]);
  });
}

/** When the e2e user was last active in the demo workspace, or null. */
export async function e2eLastActive(): Promise<Date | null> {
  let at: Date | null = null;
  await asSystem(async (client) => {
    const { rows } = await client.query<{ at: Date | null }>(
      `select m.last_active_at as at from memberships m join users u on u.id = m.user_id
        where m.workspace_id = $1 and u.email = $2`,
      [DEMO_WORKSPACE_ID, E2E_USER.email],
    );
    at = rows[0]?.at ?? null;
  });
  return at;
}

/** The people the sign-up source spec signs up as, one per project, case and run. */
export function signupSourceFixture(project: string, tag: string) {
  return { email: `e2e-source-${tag}-${project}-${VERIFY_RUN}@example.com`, name: "Sol Source" };
}

/**
 * An invitation into the demo workspace for the sign-up source spec, after the first account an
 * invitation is the only way to sign up with a password. Returns its token, or null when there's
 * no DATABASE_SYSTEM_URL to write with.
 */
export async function addSignupSourceInvitation(
  project: string,
  tag: string,
): Promise<string | null> {
  await removeSignupSourceFixture(project, tag);
  const { email } = signupSourceFixture(project, tag);
  const token = randomBytes(32).toString("base64url");
  const done = await asSystem((client) =>
    client.query(
      `insert into invitations (workspace_id, id, email, role, token_hash, expires_at)
       values ($1, gen_random_uuid(), $2, 'member', $3, now() + interval '1 day')`,
      [DEMO_WORKSPACE_ID, email, createHash("sha256").update(token).digest("hex")],
    ),
  );
  return done ? token : null;
}

/** Removes the sign-up source spec's account and invitation. */
export async function removeSignupSourceFixture(project: string, tag: string): Promise<void> {
  const { email } = signupSourceFixture(project, tag);
  await asSystem(async (client) => {
    await client.query("delete from invitations where workspace_id = $1 and email = $2", [
      DEMO_WORKSPACE_ID,
      email,
    ]);
    await client.query("delete from users where email = $1", [email]);
  });
}

/** The sign-up source stored for an address: undefined when there's no such account. */
export async function storedSignupSource(email: string): Promise<unknown> {
  let source: unknown = undefined;
  await asSystem(async (client) => {
    const { rows } = await client.query<{ source: unknown }>(
      "select signup_source as source from users where email = $1",
      [email],
    );
    source = rows.length > 0 ? rows[0]?.source : undefined;
  });
  return source;
}

/**
 * A fresh setup code for the first account, replacing the one the web app printed at startup, the
 * way a restart would: the e2e run can't read the log, and only a hash is stored. Null once the
 * database has an account, or when there's no system URL to write with.
 */
export async function freshSetupCode(): Promise<string | null> {
  let code: string | null = null;
  await asSystem(async (client) => {
    code = await issueSetupCode(client);
  });
  return code;
}
