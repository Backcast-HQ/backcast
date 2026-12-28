import type { APIRequestContext } from "@playwright/test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import pg from "pg";

// Test fixtures written through the app's own database role and RLS. The setup step joins the e2e
// user to the demo workspace as a member; specs for what owners and admins can do raise that role
// here. It's never lowered again: no spec relies on being a member.

export const DEMO_WORKSPACE_ID = "8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de001";
export const DEMO_BRAND_ID = "8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de002";

/**
 * Connections that exist only for specs to change, one per Playwright project so the phone and
 * desktop runs never race. CSV feeds no catalog metric, so changing them never moves a number the
 * Overview specs read.
 */
export const FIXTURE_CONNECTIONS = {
  phone: { id: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0101", account: "e2e-phone.csv" },
  desktop: { id: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0102", account: "e2e-desktop.csv" },
} as const;

const FIXTURE_LOGIN_ID = "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0201";

/**
 * A connection on a platform the worker runs, with a working login, so Sync now is offered. Out
 * of reports, and never synced (no sync_state), so it moves no number and holds back no period.
 * Its login has no credentials: no worker runs against the e2e database.
 */
export const SYNC_FIXTURE = {
  id: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0103",
  loginId: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0202",
  account: "E2E-SYNC",
  name: "E2E sync fixture",
} as const;

/** The demo's GA4 connection (packages/demo/src/load.ts). */
export const DEMO_GA4_CONNECTION_ID = "8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de104";

export function databaseUrl(): string {
  if (!process.env.DATABASE_URL) {
    try {
      // Local runs read the app's own settings; CI sets the variable.
      process.loadEnvFile(fileURLToPath(new URL("../.env.local", import.meta.url)));
    } catch {
      // No file: the check below says what's missing.
    }
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL must be set for the e2e fixtures");
  return url;
}

export function inDemo(fn: (client: pg.Client) => Promise<void>): Promise<void> {
  return inWorkspace(DEMO_WORKSPACE_ID, fn);
}

/** The same, in another workspace. */
export async function inWorkspace(
  workspaceId: string,
  fn: (client: pg.Client) => Promise<void>,
): Promise<void> {
  const client = new pg.Client({ connectionString: databaseUrl() });
  await client.connect();
  try {
    await client.query("begin");
    await client.query("select set_config('app.workspace_id', $1, true)", [workspaceId]);
    await fn(client);
    await client.query("commit");
  } finally {
    await client.end();
  }
}

/** Makes the signed-in e2e user an admin of the demo workspace. Safe to run again. */
export async function makeDemoAdmin(request: APIRequestContext): Promise<void> {
  const session = (await (await request.get("/api/auth/get-session")).json()) as {
    user?: { id?: string };
  } | null;
  const userId = session?.user?.id;
  if (!userId) throw new Error("the e2e user isn't signed in");
  await inDemo((c) =>
    c
      .query(
        "update memberships set role = 'admin' where workspace_id = $1 and user_id = $2 and role = 'member'",
        [DEMO_WORKSPACE_ID, userId],
      )
      .then(() => undefined),
  );
}

/**
 * A report in the demo brand last saved by the signed-in e2e user, for the demo's privacy check:
 * a member of the demo sees "Demo member" where the reports list names who saved it. Returns its
 * name; `removeDemoAuthoredReport` takes it out.
 */
export async function addDemoAuthoredReport(
  request: APIRequestContext,
  project: string,
): Promise<string> {
  const session = (await (await request.get("/api/auth/get-session")).json()) as {
    user?: { id?: string };
  } | null;
  const userId = session?.user?.id;
  if (!userId) throw new Error("the e2e user isn't signed in");
  await removeDemoAuthoredReport(project);
  await inDemo((c) =>
    c
      .query(
        `insert into reports (workspace_id, id, brand_id, name, definition, created_by, updated_by)
         values ($1, gen_random_uuid(), $2, $3, '{}'::jsonb, $4, $4)`,
        [DEMO_WORKSPACE_ID, DEMO_BRAND_ID, demoAuthoredReport(project), userId],
      )
      .then(() => undefined),
  );
  return demoAuthoredReport(project);
}

const demoAuthoredReport = (project: string) => `E2E demo privacy (${project})`;

/** Takes someone out of the demo workspace, by email, if they're in it. */
export async function removeDemoMember(email: string): Promise<void> {
  await inDemo((c) =>
    c
      .query(
        `delete from memberships where workspace_id = $1
           and user_id in (select id from users where lower(email) = lower($2))`,
        [DEMO_WORKSPACE_ID, email],
      )
      .then(() => undefined),
  );
}

export async function removeDemoAuthoredReport(project: string): Promise<void> {
  await inDemo((c) =>
    c
      .query("delete from reports where workspace_id = $1 and name = $2", [
        DEMO_WORKSPACE_ID,
        demoAuthoredReport(project),
      ])
      .then(() => undefined),
  );
}

/**
 * The prefix of every API key a Playwright project makes in the demo workspace, one per project so
 * the phone and desktop runs never clear each other's keys.
 */
export function fixtureKeyPrefix(project: string): string {
  return `E2E key (${project})`;
}

/** Deletes the API keys one project's specs made in the demo workspace. */
export async function deleteFixtureApiKeys(project: string): Promise<void> {
  await inDemo((c) =>
    c
      .query("delete from api_keys where workspace_id = $1 and starts_with(name, $2)", [
        DEMO_WORKSPACE_ID,
        fixtureKeyPrefix(project),
      ])
      .then(() => undefined),
  );
}

/** Removes the demo workspace's AI settings, so a spec starts with the assistant not set up. */
export async function clearDemoAiSettings(): Promise<void> {
  await inDemo((c) =>
    c
      .query("delete from ai_settings where workspace_id = $1", [DEMO_WORKSPACE_ID])
      .then(() => undefined),
  );
}

/**
 * Runs `fn` while holding a lock the other Playwright project's AI specs wait on: the demo
 * workspace has one set of AI settings, so the phone and desktop runs take turns with it.
 */
export async function withAiSettingsLock<T>(fn: () => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: databaseUrl() });
  await client.connect();
  try {
    await client.query("select pg_advisory_lock(hashtext('e2e:ai_settings'))");
    return await fn();
  } finally {
    // Ending the session releases the lock.
    await client.end();
  }
}

/**
 * Runs `fn` while holding a lock the other Playwright project's specs on the demo brand's halves
 * wait on, with the demo store given leads too (`both`) when `leads` is set, and a store again
 * after. The demo brand is a store; its Leads half, where Google Ads lead actions are chosen, shows
 * only while it counts leads.
 */
export async function withDemoBrandType<T>(leads: boolean, fn: () => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: databaseUrl() });
  await client.connect();
  const type = (t: string) =>
    inDemo((c) =>
      c
        .query("update brands set business_type = $2 where id = $1", [DEMO_BRAND_ID, t])
        .then(() => undefined),
    );
  try {
    await client.query("select pg_advisory_lock(hashtext('e2e:demo_brand_type'))");
    if (leads) await type("both");
    return await fn();
  } finally {
    if (leads) await type("online_store");
    // Ending the session releases the lock.
    await client.end();
  }
}

/** Clears the demo brand's purchase actions, so it starts with none chosen (ADR 0016). */
/** Removes the demo brand's Google Ads lead actions (ADR 0032), so a spec starts from none. */
export async function clearDemoLeadActions(): Promise<void> {
  await inDemo((c) =>
    c
      .query("delete from brand_lead_actions where brand_id = $1", [DEMO_BRAND_ID])
      .then(() => undefined),
  );
}

/** Puts the demo brand's CallRail lead choices back to none (ADR 0049). */
export async function clearDemoCallRailLeads(): Promise<void> {
  await inDemo((c) =>
    c
      .query("update brands set lead_call_rule = 'none', lead_forms = 'none' where id = $1", [
        DEMO_BRAND_ID,
      ])
      .then(() => undefined),
  );
}

export async function clearDemoPurchaseActions(): Promise<void> {
  await inDemo((c) =>
    c
      .query("delete from brand_purchase_actions where brand_id = $1", [DEMO_BRAND_ID])
      .then(() => undefined),
  );
}

/**
 * Adds the fixture connections to the demo brand, on, in reports and with a working login. Safe
 * to run again.
 */
export async function resetFixtureConnections(): Promise<void> {
  await inDemo(async (c) => {
    for (const { id, account } of Object.values(FIXTURE_CONNECTIONS)) {
      await c.query(
        `insert into connections
           (workspace_id, id, brand_id, provider, external_account_id, name, enabled, in_reports)
         values ($1, $2, $3, 'csv', $4, 'E2E fixture file', true, true)
         on conflict (id) do update set enabled = true, in_reports = true`,
        [DEMO_WORKSPACE_ID, id, DEMO_BRAND_ID, account],
      );
    }
    // One working login for both, so the page shows them as able to sync. It has no credentials:
    // no worker runs against the e2e database, so nothing ever reads them.
    const login = async (id: string, provider: string, identity: string) =>
      c.query(
        `insert into logins (workspace_id, id, provider, label, identity_key, status)
         values ($1, $2, $3, 'E2E fixture login', $4, 'ok')
         on conflict (workspace_id, provider, identity_key) do update set status = 'ok'`,
        [DEMO_WORKSPACE_ID, id, provider, identity],
      );
    const link = (connectionId: string, loginId: string, provider: string) =>
      c.query(
        `insert into connection_logins
           (workspace_id, connection_id, login_id, provider, priority, not_before)
         values ($1, $2, $3, $4, 0, null)
         on conflict (workspace_id, connection_id, login_id) do update set not_before = null`,
        [DEMO_WORKSPACE_ID, connectionId, loginId, provider],
      );
    await login(FIXTURE_LOGIN_ID, "csv", "e2e-fixture");
    for (const { id } of Object.values(FIXTURE_CONNECTIONS)) {
      await link(id, FIXTURE_LOGIN_ID, "csv");
    }
    await c.query(
      `insert into connections
         (workspace_id, id, brand_id, provider, external_account_id, name, enabled, in_reports)
       values ($1, $2, $3, 'klaviyo', $4, $5, true, false)
       on conflict (id) do update set enabled = true, in_reports = false`,
      [DEMO_WORKSPACE_ID, SYNC_FIXTURE.id, DEMO_BRAND_ID, SYNC_FIXTURE.account, SYNC_FIXTURE.name],
    );
    await login(SYNC_FIXTURE.loginId, "klaviyo", "e2e-sync-fixture");
    await link(SYNC_FIXTURE.id, SYNC_FIXTURE.loginId, "klaviyo");
  });
}

/**
 * A failing connection for the Health spec, one per Playwright project: on a platform the worker
 * runs, with a working login, one stream failing with a stored error and one fine. Out of reports,
 * so it moves no number. Its login has no credentials: no worker runs against the e2e database.
 */
export const HEALTH_FIXTURES = {
  phone: {
    id: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0121",
    loginId: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0221",
    account: "E2E-HEALTH-PHONE",
    name: "E2E health fixture (phone)",
  },
  desktop: {
    id: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0122",
    loginId: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0222",
    account: "E2E-HEALTH-DESKTOP",
    name: "E2E health fixture (desktop)",
  },
} as const;

/**
 * Deletes the sync and backfill jobs waiting for one fixture connection. No worker runs against
 * the e2e database, so a queued job would otherwise wait for ever.
 */
export async function clearWaitingSyncs(connectionId: string): Promise<void> {
  await inDemo((c) =>
    c
      .query(
        "delete from pgboss.job where name = 'sync.connection' and singleton_key = $1 and state = 'created'",
        [connectionId],
      )
      .then(() => undefined),
  );
}

/** Adds one project's Health fixture if it isn't there, leaving it alone if it is. */
export async function ensureHealthFixture(project: "phone" | "desktop"): Promise<void> {
  let found = false;
  await inDemo(async (c) => {
    const rows = await c.query("select 1 from connections where id = $1", [
      HEALTH_FIXTURES[project].id,
    ]);
    found = (rows.rowCount ?? 0) > 0;
  });
  if (!found) await resetHealthFixture(project);
}

/** Adds one project's Health fixture, or puts it back as it was. Safe to run again. */
export async function resetHealthFixture(project: "phone" | "desktop"): Promise<void> {
  const f = HEALTH_FIXTURES[project];
  await inDemo(async (c) => {
    await c.query(
      `insert into connections
         (workspace_id, id, brand_id, provider, external_account_id, name, enabled, in_reports,
          account_time_zone, account_currency)
       values ($1, $2, $3, 'klaviyo', $4, $5, true, false, 'America/New_York', 'USD')
       on conflict (id) do update set enabled = true, in_reports = false`,
      [DEMO_WORKSPACE_ID, f.id, DEMO_BRAND_ID, f.account, f.name],
    );
    await c.query(
      `insert into logins (workspace_id, id, provider, label, identity_key, status)
       values ($1, $2, 'klaviyo', 'E2E fixture login', $3, 'ok')
       on conflict (workspace_id, provider, identity_key) do update set status = 'ok'`,
      [DEMO_WORKSPACE_ID, f.loginId, `e2e-health-${project}`],
    );
    await c.query(
      `insert into connection_logins
         (workspace_id, connection_id, login_id, provider, priority, not_before)
       values ($1, $2, $3, 'klaviyo', 0, null)
       on conflict (workspace_id, connection_id, login_id) do update set not_before = null`,
      [DEMO_WORKSPACE_ID, f.id, f.loginId],
    );
    await c.query(
      `insert into sync_state
         (workspace_id, connection_id, stream, status, consecutive_failures, last_success_at,
          complete_through, last_error, last_error_at)
       values
         ($1, $2, 'campaign_performance_daily', 'failing', 2, '2026-12-13T14:00:00Z',
          '2026-12-12', 'platform_refused', '2026-12-14T14:00:00Z'),
         ($1, $2, 'flow_performance_daily', 'ok', 0, '2026-12-14T14:00:00Z',
          '2026-12-13', null, null)
       on conflict (workspace_id, connection_id, stream) do update set
         status = excluded.status,
         consecutive_failures = excluded.consecutive_failures,
         last_success_at = excluded.last_success_at,
         complete_through = excluded.complete_through,
         last_error = excluded.last_error,
         last_error_at = excluded.last_error_at`,
      [DEMO_WORKSPACE_ID, f.id],
    );
  });
}

/**
 * A connection that's down, one per project, for the alerts spec: its only login needs signing in
 * again. Out of reports, so it moves no number. Added for one test and removed after it, since it
 * puts a banner on the demo brand's pages.
 */
export const ALERT_FIXTURES = {
  phone: {
    id: "8d1c3f0e-5a7b-4c2d-9e6f-0e2ea1e70001",
    loginId: "8d1c3f0e-5a7b-4c2d-9e6f-0e2ea1e70101",
    name: "E2E alerts (phone)",
  },
  desktop: {
    id: "8d1c3f0e-5a7b-4c2d-9e6f-0e2ea1e70002",
    loginId: "8d1c3f0e-5a7b-4c2d-9e6f-0e2ea1e70102",
    name: "E2E alerts (desktop)",
  },
} as const;

export async function addAlertFixture(project: "phone" | "desktop"): Promise<void> {
  const { id, loginId, name } = ALERT_FIXTURES[project];
  await inDemo(async (c) => {
    await c.query(
      `insert into connections
         (workspace_id, id, brand_id, provider, external_account_id, name, enabled, in_reports)
       values ($1, $2, $3, 'csv', $4, $5, true, false)
       on conflict (id) do update set enabled = true`,
      [DEMO_WORKSPACE_ID, id, DEMO_BRAND_ID, `e2e-alerts-${project}.csv`, name],
    );
    await c.query(
      `insert into logins (workspace_id, id, provider, label, identity_key, status)
       values ($1, $2, 'csv', 'E2E alerts login', $3, 'reauth_required')
       on conflict (workspace_id, provider, identity_key) do update set status = 'reauth_required'`,
      [DEMO_WORKSPACE_ID, loginId, `e2e-alerts-${project}`],
    );
    await c.query(
      `insert into connection_logins (workspace_id, connection_id, login_id, provider, priority)
       values ($1, $2, $3, 'csv', 0)
       on conflict (workspace_id, connection_id, login_id) do nothing`,
      [DEMO_WORKSPACE_ID, id, loginId],
    );
  });
}

export async function removeAlertFixture(project: "phone" | "desktop"): Promise<void> {
  const { id, loginId } = ALERT_FIXTURES[project];
  await inDemo(async (c) => {
    await c.query("delete from connections where workspace_id = $1 and id = $2", [
      DEMO_WORKSPACE_ID,
      id,
    ]);
    await c.query("delete from logins where workspace_id = $1 and id = $2", [
      DEMO_WORKSPACE_ID,
      loginId,
    ]);
  });
}

/**
 * The prefix of every platform app one spec file adds to the demo workspace in one Playwright
 * project, so spec files running at once never clear each other's apps.
 */
export function fixtureAppPrefix(spec: string, project: string): string {
  return `E2E app (${spec}, ${project})`;
}

/**
 * The connector each project's spec hides and shows again. Neither is one another spec picks from
 * the platform list, so specs running at once never miss it there.
 */
export const HIDDEN_FIXTURES = {
  phone: { provider: "choozle", name: "Choozle", row: "Choozle" },
  desktop: { provider: "csv", name: "CSV file", row: "CSV file" },
} as const;

/** Shows the demo workspace's connectors again, as a spec that hid them leaves them. */
export async function showFixtureConnectors(providers: readonly string[]): Promise<void> {
  await inDemo((c) =>
    c
      .query("delete from hidden_connectors where workspace_id = $1 and provider = any($2)", [
        DEMO_WORKSPACE_ID,
        providers,
      ])
      .then(() => undefined),
  );
}

/** Deletes the platform apps one spec file added in one project. */
export async function deleteFixtureApps(spec: string, project: string): Promise<void> {
  await inDemo((c) =>
    c
      .query("delete from platform_apps where workspace_id = $1 and starts_with(label, $2)", [
        DEMO_WORKSPACE_ID,
        fixtureAppPrefix(spec, project),
      ])
      .then(() => undefined),
  );
}

/**
 * A connection for one project's spec to remove, with a row of synced data, out of reports so it
 * never moves a number another spec reads. Made again on each run.
 */
export const REMOVE_FIXTURES = {
  phone: { id: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0111", account: "e2e-remove-phone.csv" },
  desktop: { id: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0112", account: "e2e-remove-desktop.csv" },
} as const;

export async function addRemoveFixture(project: "phone" | "desktop"): Promise<void> {
  const { id, account } = REMOVE_FIXTURES[project];
  await inDemo(async (c) => {
    await c.query(
      `insert into connections
         (workspace_id, id, brand_id, provider, external_account_id, name, enabled, in_reports)
       values ($1, $2, $3, 'csv', $4, 'E2E removable file', false, false)
       on conflict (id) do update set removed_at = null`,
      [DEMO_WORKSPACE_ID, id, DEMO_BRAND_ID, account],
    );
    await c.query(
      `insert into wh.web_key_event_daily
         (workspace_id, connection_id, date, channel_group, event_name, source_tz, key_events, run_id)
       values ($1, $2, '2026-11-20', 'Direct', 'e2e_removable', 'UTC', 1, gen_random_uuid())
       on conflict do nothing`,
      [DEMO_WORKSPACE_ID, id],
    );
  });
}

/**
 * Whether the removable connection is still in use (not removed), and whether a purge job was
 * queued for it. No worker runs in e2e, so the job's own work is tested in the worker's tests.
 */
export async function removeFixtureState(
  project: "phone" | "desktop",
): Promise<{ live: boolean; purgeQueued: boolean }> {
  let state = { live: true, purgeQueued: false };
  await inDemo(async (c) => {
    const found = await c.query<{ live: boolean; queued: boolean }>(
      `select exists (select 1 from connections where id = $1 and removed_at is null) as live,
              exists (select 1 from pgboss.job
                      where name = 'connection.purge' and singleton_key = $1::text) as queued`,
      [REMOVE_FIXTURES[project].id],
    );
    state = {
      live: found.rows[0]?.live ?? true,
      purgeQueued: found.rows[0]?.queued ?? false,
    };
  });
  return state;
}

/** How many rows the removable connection still has: itself plus its synced data. */
export async function removeFixtureRows(project: "phone" | "desktop"): Promise<number> {
  let rows = 0;
  await inDemo(async (c) => {
    const found = await c.query<{ n: string }>(
      `select (select count(*) from connections where id = $1)
            + (select count(*) from wh.web_key_event_daily where connection_id = $1) as n`,
      [REMOVE_FIXTURES[project].id],
    );
    rows = Number(found.rows[0]?.n ?? 0);
  });
  return rows;
}

/**
 * What the sheet spec uses in one project: the refresh token it pastes (the fake Google in
 * lib/e2e-google.ts makes the login's identity from it) and the spreadsheet it links.
 */
export function sheetFixture(project: string) {
  const name = project.replace(/[^a-z]/gi, "");
  return {
    refreshToken: `sheets-${name}`,
    identity: `e2e-sheets-${name}`,
    spreadsheetId: `1E2eSheet${name}0000000000000000`,
  };
}

/** Deletes the sheet connection and login one project's spec made, with their data. */
export async function deleteFixtureSheets(project: string): Promise<void> {
  const { identity, spreadsheetId } = sheetFixture(project);
  await inDemo(async (c) => {
    await c.query(
      "delete from connections where workspace_id = $1 and provider = 'sheets' and starts_with(external_account_id, $2)",
      [DEMO_WORKSPACE_ID, spreadsheetId],
    );
    await c.query(
      "delete from logins where workspace_id = $1 and provider = 'sheets' and identity_key = $2",
      [DEMO_WORKSPACE_ID, identity],
    );
  });
}

/**
 * A Google sign-in a spec finishes through lib/e2e-google.ts's stand-in, for a refresh token of
 * its own (one per project): the identity Backcast keys its logins by, and the code the spec's stand-in for Google's
 * consent screen sends back, granting `scopes` (as e2eGrantCode in lib/e2e-google.ts makes it).
 */
export function googleGrantFixture(refreshToken: string) {
  return {
    refreshToken,
    identity: `e2e-${refreshToken}`,
    code: (scopes: readonly string[]) =>
      "e2e-grant." +
      Buffer.from(JSON.stringify({ refreshToken, scope: scopes.join(" ") })).toString("base64url"),
  };
}

/** Deletes the logins one Google sign-in fixture made, and the connections they serve. */
export async function deleteGoogleGrant(refreshToken: string): Promise<void> {
  const { identity } = googleGrantFixture(refreshToken);
  await inDemo(async (c) => {
    await c.query(
      `delete from connections where workspace_id = $1 and id in (
         select cl.connection_id from connection_logins cl join logins l
           on l.workspace_id = cl.workspace_id and l.id = cl.login_id
         where l.workspace_id = $1 and l.identity_key = $2)`,
      [DEMO_WORKSPACE_ID, identity],
    );
    await c.query("delete from logins where workspace_id = $1 and identity_key = $2", [
      DEMO_WORKSPACE_ID,
      identity,
    ]);
  });
}

/** The file link one project's CSV spec connects, on the fake file host in lib/e2e-google.ts. */
export function csvFixture(project: string) {
  const name = project.replace(/[^a-z]/gi, "");
  return {
    folder: `https://files.e2e.example/${name}/`,
    link: `https://files.e2e.example/${name}/kosten.csv`,
    authorization: `Bearer e2e-csv-${name}`,
  };
}

/** Deletes the CSV connection one project's spec made, its login, and their data. */
export async function deleteFixtureFiles(project: string): Promise<void> {
  const { folder } = csvFixture(project);
  await inDemo(async (c) => {
    const mine = await c.query<{ id: string }>(
      "select id from connections where workspace_id = $1 and provider = 'csv' and starts_with(external_account_id, $2)",
      [DEMO_WORKSPACE_ID, folder],
    );
    const ids = mine.rows.map((r) => r.id);
    await c.query(
      `delete from logins where workspace_id = $1 and provider = 'csv'
         and id in (select login_id from connection_logins where connection_id = any($2))`,
      [DEMO_WORKSPACE_ID, ids],
    );
    await c.query("delete from connections where workspace_id = $1 and id = any($2)", [
      DEMO_WORKSPACE_ID,
      ids,
    ]);
  });
}

/** One project's request on the fake JSON API (lib/e2e-google.ts), and its login's token. */
export function httpFixture(project: string) {
  const name = project.replace(/[^a-z]/gi, "").toLowerCase();
  return {
    origin: "https://api.e2e.example",
    url: `https://api.e2e.example/${name}/daily`,
    token: `e2e-http-${name}`,
    /** The connection's external id starts with this. */
    prefix: `api.e2e.example/${name}/`,
  };
}

/** Deletes the HTTP request connections one project's spec made, their logins, and their data. */
export async function deleteHttpFixtures(project: string): Promise<void> {
  const { prefix } = httpFixture(project);
  await inDemo(async (c) => {
    const mine = await c.query<{ id: string }>(
      "select id from connections where workspace_id = $1 and provider = 'http' and starts_with(external_account_id, $2)",
      [DEMO_WORKSPACE_ID, prefix],
    );
    const ids = mine.rows.map((r) => r.id);
    await c.query(
      `delete from logins where workspace_id = $1 and provider = 'http'
         and id in (select login_id from connection_logins where connection_id = any($2))`,
      [DEMO_WORKSPACE_ID, ids],
    );
    await c.query("delete from connections where workspace_id = $1 and id = any($2)", [
      DEMO_WORKSPACE_ID,
      ids,
    ]);
  });
}

/**
 * Removes the demo brand's connections to the fake Meta ad accounts (e2e/fake-meta.mjs) that the
 * account-picker spec connected, by account. The logins stay: both projects share them.
 */
export async function deleteFakeMetaConnections(accounts: readonly string[]): Promise<void> {
  await inDemo((c) =>
    c
      .query(
        `delete from connections
         where workspace_id = $1 and brand_id = $2 and provider = 'meta-ads'
           and external_account_id = any($3)`,
        [DEMO_WORKSPACE_ID, DEMO_BRAND_ID, accounts],
      )
      .then(() => undefined),
  );
}

/** Unlinks every login from the demo brand's fake Meta connection, as if another login served it. */
export async function unlinkFakeMetaConnection(account: string): Promise<void> {
  await inDemo((c) =>
    c
      .query(
        `delete from connection_logins cl using connections c
         where cl.workspace_id = c.workspace_id and cl.connection_id = c.id
           and c.workspace_id = $1 and c.brand_id = $2 and c.provider = 'meta-ads'
           and c.external_account_id = $3`,
        [DEMO_WORKSPACE_ID, DEMO_BRAND_ID, account],
      )
      .then(() => undefined),
  );
}

export async function deleteFakeTikTokConnections(accounts: readonly string[]): Promise<void> {
  await inDemo((c) =>
    c
      .query(
        `delete from connections
         where workspace_id = $1 and brand_id = $2 and provider = 'tiktok-ads'
           and external_account_id = any($3)`,
        [DEMO_WORKSPACE_ID, DEMO_BRAND_ID, accounts],
      )
      .then(() => undefined),
  );
}

export async function deleteFakeLinkedInConnections(accounts: readonly string[]): Promise<void> {
  await inDemo((c) =>
    c
      .query(
        `delete from connections
         where workspace_id = $1 and brand_id = $2 and provider = 'linkedin-ads'
           and external_account_id = any($3)`,
        [DEMO_WORKSPACE_ID, DEMO_BRAND_ID, accounts],
      )
      .then(() => undefined),
  );
}

/**
 * The Choozle API profile and accounts one project's Integrations logins spec uses, on the fake
 * API (e2e/fake-choozle.mjs): no other spec's.
 */
export function integrationsChoozleFixture(project: string) {
  const p = project === "phone" ? "phone" : "desktop";
  const i = p === "phone" ? 0 : 1;
  return {
    email: `e2e-integrations-${p}@example.com`,
    label: `Choozle (e2e-integrations-${p}@example.com)`,
    accounts: [
      { id: `5901${i}1`, name: `E2E Integrations ${p} Roasters` },
      { id: `5901${i}2`, name: `E2E Integrations ${p} Bakery` },
    ],
  } as const;
}

/** Deletes one project's Integrations Choozle login and the connections it made, in any brand. */
export async function deleteIntegrationsChoozle(project: string): Promise<void> {
  const { label, accounts } = integrationsChoozleFixture(project);
  await inDemo(async (c) => {
    await c.query(
      `delete from connections
       where workspace_id = $1 and provider = 'choozle' and external_account_id = any($2)`,
      [DEMO_WORKSPACE_ID, accounts.map((a) => a.id)],
    );
    await c.query(
      "delete from logins where workspace_id = $1 and provider = 'choozle' and label = $2",
      [DEMO_WORKSPACE_ID, label],
    );
  });
}

/** Removes the Choozle connections a run made to the fake API's accounts. */
export async function deleteFakeChoozleConnections(accounts: readonly string[]): Promise<void> {
  await inDemo((c) =>
    c
      .query(
        `delete from connections
         where workspace_id = $1 and brand_id = $2 and provider = 'choozle'
           and external_account_id = any($3)`,
        [DEMO_WORKSPACE_ID, DEMO_BRAND_ID, accounts],
      )
      .then(() => undefined),
  );
}

/**
 * Removes the demo brand's connections to the fake Merchant Center accounts (e2e/fake-merchant.mjs)
 * that the Merchant Center spec connected, by account. The login stays: both projects share it.
 */
export async function deleteFakeMerchantConnections(accounts: readonly string[]): Promise<void> {
  await inDemo((c) =>
    c
      .query(
        `delete from connections
         where workspace_id = $1 and brand_id = $2 and provider = 'merchant-center'
           and external_account_id = any($3)`,
        [DEMO_WORKSPACE_ID, DEMO_BRAND_ID, accounts],
      )
      .then(() => undefined),
  );
}

/**
 * Removes the demo brand's connections to the fake YouTube channels (e2e/fake-youtube.mjs) that the
 * YouTube spec connected, by channel. The logins stay.
 */
export async function deleteFakeYoutubeConnections(channels: readonly string[]): Promise<void> {
  await inDemo((c) =>
    c
      .query(
        `delete from connections
         where workspace_id = $1 and brand_id = $2 and provider = 'youtube'
           and external_account_id = any($3)`,
        [DEMO_WORKSPACE_ID, DEMO_BRAND_ID, channels],
      )
      .then(() => undefined),
  );
}

/**
 * Removes the demo brand's connection to a fake HubSpot portal (e2e/fake-hubspot.mjs) and returns
 * the zone it was saved with, if there was one. The login stays, as the Meta spec's do.
 */
export async function deleteFakeHubSpotConnection(portalId: string): Promise<string | null> {
  let zone: string | null = null;
  await inDemo(async (c) => {
    const found = await c.query<{ account_time_zone: string | null }>(
      `delete from connections
       where workspace_id = $1 and brand_id = $2 and provider = 'hubspot'
         and external_account_id = $3
       returning account_time_zone`,
      [DEMO_WORKSPACE_ID, DEMO_BRAND_ID, portalId],
    );
    zone = found.rows[0]?.account_time_zone ?? null;
  });
  return zone;
}

/**
 * Two CSV files per project that share a custom metric (ADR 0015), so their cards say what each
 * feeds and what it's summed with. Paused and never synced, so they hold nothing back; in reports,
 * but custom metrics feed no dashboard number. Made again on each run.
 */
export const FEEDS_FIXTURES = {
  phone: {
    a: { id: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0121", name: "E2E phone offline.csv" },
    b: { id: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0122", name: "E2E phone agency.csv" },
    metric: "e2e_phone_spend",
    only: "e2e_phone_calls",
  },
  desktop: {
    a: { id: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0123", name: "E2E desktop offline.csv" },
    b: { id: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0124", name: "E2E desktop agency.csv" },
    metric: "e2e_desktop_spend",
    only: "e2e_desktop_calls",
  },
} as const;

export async function addFeedsFixture(project: "phone" | "desktop"): Promise<void> {
  await removeFeedsFixture(project);
  const { a, b, metric, only } = FEEDS_FIXTURES[project];
  await inDemo(async (c) => {
    for (const conn of [a, b]) {
      await c.query(
        `insert into connections
           (workspace_id, id, brand_id, provider, external_account_id, name, enabled, in_reports)
         values ($1, $2, $3, 'csv', $4, $5, false, true)`,
        [
          DEMO_WORKSPACE_ID,
          conn.id,
          DEMO_BRAND_ID,
          `https://files.e2e.example/feeds/${conn.id}.csv`,
          conn.name,
        ],
      );
    }
    await c.query(
      "select ensure_month_partitions('wh.custom_daily'::regclass, '2026-11-01', '2026-11-30')",
    );
    const rows: [string, string, string][] = [
      [a.id, metric, "Spend ($)"],
      [b.id, metric, "spend"],
      [a.id, only, "Calls"],
    ];
    for (const [id, key, label] of rows) {
      await c.query(
        `insert into wh.custom_daily
           (workspace_id, connection_id, date, dims_key, metric, label, source_tz, value, run_id)
         values ($1, $2, '2026-11-20', '', $3, $4, 'UTC', 10, gen_random_uuid())`,
        [DEMO_WORKSPACE_ID, id, key, label],
      );
    }
  });
}

export async function removeFeedsFixture(project: "phone" | "desktop"): Promise<void> {
  const { a, b } = FEEDS_FIXTURES[project];
  await inDemo(async (c) => {
    await c.query(
      "delete from wh.custom_daily where workspace_id = $1 and connection_id = any($2)",
      [DEMO_WORKSPACE_ID, [a.id, b.id]],
    );
    await c.query("delete from connections where workspace_id = $1 and id = any($2)", [
      DEMO_WORKSPACE_ID,
      [a.id, b.id],
    ]);
  });
}

/**
 * A published report in the demo brand and a share link to it, written straight to the tables.
 * Returns the link's path, `/r/<token>`, and the report's id; `removeSeededReport` takes it out.
 */
export async function seedReportLink(
  name: string,
  definition: Record<string, unknown>,
): Promise<{ path: string; reportId: string }> {
  const reportId = randomUUID();
  await inDemo(async (c) => {
    await c.query(
      `insert into reports (workspace_id, id, brand_id, name, definition, published_version)
       values ($1, $2, $3, $4, $5, 1)`,
      [DEMO_WORKSPACE_ID, reportId, DEMO_BRAND_ID, name, definition],
    );
    await c.query(
      `insert into report_versions (workspace_id, id, report_id, version, name, definition)
       values ($1, gen_random_uuid(), $2, 1, $3, $4)`,
      [DEMO_WORKSPACE_ID, reportId, name, definition],
    );
  });
  return { path: await seedLink("saved_report", reportId, {}, name.slice(0, 80)), reportId };
}

/** Takes out a report `seedReportLink` made, and revokes its links (they're never deleted). */
export async function removeSeededReport(reportId: string): Promise<void> {
  await inDemo(async (c) => {
    await c.query(
      "update share_links set revoked_at = now() where workspace_id = $1 and view_id = $2 and revoked_at is null",
      [DEMO_WORKSPACE_ID, reportId],
    );
    await c.query("delete from reports where workspace_id = $1 and id = $2", [
      DEMO_WORKSPACE_ID,
      reportId,
    ]);
  });
}

/**
 * A brand-level share link as an earlier version made it (ADR 0020's `brand_report` or
 * `brand_overview`), written straight to the table: the app no longer offers them, but links already
 * sent keep opening until they're revoked. Returns its path, `/r/<token>`. Its sealed copy is a
 * placeholder, since opening a link never reads it. In the demo, or `where` says.
 */
export async function seedBrandLink(
  kind: "brand_report" | "brand_overview",
  controls: Record<string, unknown>,
  label: string,
  where = { workspaceId: DEMO_WORKSPACE_ID, brandId: DEMO_BRAND_ID },
): Promise<string> {
  return seedLink(kind, where.brandId, controls, label, where);
}

/** A share link to any view of a brand, the demo's unless `where` says; returns its path. */
async function seedLink(
  kind: "brand_report" | "brand_overview" | "saved_report",
  viewId: string,
  controls: Record<string, unknown>,
  label: string,
  where = { workspaceId: DEMO_WORKSPACE_ID, brandId: DEMO_BRAND_ID },
): Promise<string> {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  const linkId = [...randomBytes(16)].map((b) => alphabet[b % 36]).join("");
  const secret = randomBytes(32).toString("base64url");
  await inWorkspace(where.workspaceId, (c) =>
    c
      .query(
        // Made by the e2e user, a member of the workspace, so it's theirs to see and revoke.
        "insert into share_links (workspace_id, link_id, brand_id, view_kind, view_id, controls, label, secret_hash, token_sealed, created_by) values ($1, $2, $3, $4, $9, $5, $6, $7, 'e2e-placeholder', (select id from users where email = $8))",
        [
          where.workspaceId,
          linkId,
          where.brandId,
          kind,
          JSON.stringify(controls),
          label,
          createHash("sha256").update(secret).digest("hex"),
          "e2e-owner@example.com",
          viewId,
        ],
      )
      .then(() => undefined),
  );
  return `/r/${linkId}_${secret}`;
}

/**
 * A HubSpot connection whose weekly check of its deals was held (ADR 0041), one per project: its
 * listing started the day before E2E_NOW, so it can be accepted. Out of reports, with no login.
 */
export const LIVE_ID_FIXTURES = {
  phone: {
    id: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e11d00001",
    listingId: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e11d00101",
    name: "E2E held check (phone)",
  },
  desktop: {
    id: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e11d00002",
    listingId: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e11d00102",
    name: "E2E held check (desktop)",
  },
} as const;

/** What `checkLiveIds` says when 24 of 120 deals are gone. */
export const LIVE_ID_REASON =
  "The weekly check found 24 of 120 records no longer on the platform (20%), over the 10% limit, so nothing was removed.";

/** Adds one project's held check, or puts it back unreleased. Safe to run again. */
export async function resetLiveIdFixture(project: "phone" | "desktop"): Promise<void> {
  const f = LIVE_ID_FIXTURES[project];
  await inDemo(async (c) => {
    await c.query(
      `insert into connections
         (workspace_id, id, brand_id, provider, external_account_id, name, enabled, in_reports,
          account_time_zone, account_currency)
       values ($1, $2, $3, 'hubspot', $4, $5, true, false, 'America/New_York', 'USD')
       on conflict (id) do nothing`,
      [DEMO_WORKSPACE_ID, f.id, DEMO_BRAND_ID, `E2E-LIVE-IDS-${project}`, f.name],
    );
    await c.query(
      `insert into sync_state (workspace_id, connection_id, stream, status, live_ids_at, live_ids_held)
       values ($1, $2, 'deals', 'ok', '2026-12-14T09:00:00Z', $3)
       on conflict (workspace_id, connection_id, stream) do update set
         live_ids_held = excluded.live_ids_held`,
      [DEMO_WORKSPACE_ID, f.id, LIVE_ID_REASON],
    );
    await c.query(
      `insert into raw.live_id_listings
         (workspace_id, id, connection_id, stream, started_at, held_reason)
       values ($1, $2, $3, 'deals', '2026-12-14T09:00:00Z', $4)
       on conflict (id) do update set released_by = null, released_at = null`,
      [DEMO_WORKSPACE_ID, f.listingId, f.id, LIVE_ID_REASON],
    );
  });
}

/** Removes one project's held check. */
export async function removeLiveIdFixture(project: "phone" | "desktop"): Promise<void> {
  await clearWaitingSyncs(LIVE_ID_FIXTURES[project].id);
  await inDemo(async (c) => {
    await c.query("delete from connections where workspace_id = $1 and id = $2", [
      DEMO_WORKSPACE_ID,
      LIVE_ID_FIXTURES[project].id,
    ]);
  });
}

/** A connection as the role that reaches plugin email, which the app's own role can't. */
async function asSystem(fn: (client: pg.Client) => Promise<unknown>): Promise<void> {
  const client = new pg.Client({ connectionString: process.env.DATABASE_SYSTEM_URL });
  await client.connect();
  try {
    await fn(client);
  } finally {
    await client.end();
  }
}

/**
 * Someone outside the demo workspace a plugin has emailed (ADR 0059). Returns their unsubscribe
 * link's token. No address is involved: the hash is random.
 */
export async function seedOutsideRecipient(kind: string): Promise<string> {
  const id = randomBytes(8).toString("hex");
  const secret = randomBytes(32).toString("base64url");
  await asSystem((c) =>
    c.query(
      `insert into outside_recipients (workspace_id, id, plugin, kind, address_hash, secret_hash)
       values ($1, $2, '@backcast/e2e-host', $3, $4, $5)`,
      [
        DEMO_WORKSPACE_ID,
        id,
        kind,
        `fp1.${randomBytes(32).toString("base64url")}`,
        createHash("sha256").update(secret).digest("hex"),
      ],
    ),
  );
  return `${id}_${secret}`;
}

/** Marks what `seedOutsideRecipient` made as stopped: the rows are never deleted on their own. */
export async function removeOutsideRecipients(kind: string): Promise<void> {
  await asSystem((c) =>
    c.query(
      "update outside_recipients set unsubscribed_at = now() where kind = $1 and unsubscribed_at is null",
      [kind],
    ),
  );
}
