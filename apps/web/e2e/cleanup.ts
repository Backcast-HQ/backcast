import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pg from "pg";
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
 * Runs `fn` as backcast_system, with DATABASE_SYSTEM_URL: from the environment (CI), else
 * apps/web/.env.local when the app under test is on this machine (a server elsewhere has a
 * database .env.local doesn't describe). False, without running `fn`, when there's no URL.
 */
async function asSystem(fn: (client: pg.Client) => Promise<unknown>): Promise<boolean> {
  const envFile = fileURLToPath(new URL("../.env.local", import.meta.url));
  const base = process.env.E2E_BASE_URL;
  const local = !base || ["localhost", "127.0.0.1"].includes(new URL(base).hostname);
  if (!process.env.DATABASE_SYSTEM_URL && local && existsSync(envFile)) {
    process.loadEnvFile(envFile);
  }
  const url = process.env.DATABASE_SYSTEM_URL;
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
