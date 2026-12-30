import { DEMO_BRAND_ID, DEMO_WORKSPACE_ID, inDemo } from "./fixtures.ts";
import { E2E_USER } from "./support.ts";

// What the docs screenshots show beyond the demo's own data: an engagement over the demo's paid
// campaigns with targets on it, and a report made from the Monthly report starter. Fixed ids and
// names, so preparing twice changes nothing; the teardown puts the demo back as it was.

export const DOCS_ENGAGEMENT = {
  id: "8d1c3f0e-5a7b-4c2d-9e6f-0d0c50000001",
  name: "Paid media, second half",
} as const;

export const DOCS_REPORT = "Monthly report";

/** What the assistant's picture asks; the teardown deletes its conversations. */
export const DOCS_QUESTION = "What can you tell me about this brand?";

// Each on the one source it reads (ADR 0042): Shopify's revenue, and Meta Ads' conversion ROAS and spend.
const TARGETS = [
  // [id, metric, rule, value, visibility, primary]
  ["8d1c3f0e-5a7b-4c2d-9e6f-0d0c50000011", "revenue@shopify", "reach", "120000", "shared", true],
  [
    "8d1c3f0e-5a7b-4c2d-9e6f-0d0c50000012",
    "ad_roas@meta-ads",
    "stay_above",
    "1.4",
    "shared",
    false,
  ],
  [
    "8d1c3f0e-5a7b-4c2d-9e6f-0d0c50000013",
    "spend@meta-ads",
    "stay_below",
    "20000",
    "internal",
    false,
  ],
] as const;

/**
 * The engagement, running June through November 2026, with the demo's paid search and paid social
 * efforts in it and a target for each month on Shopify's revenue and Meta Ads' conversion ROAS and spend.
 */
export async function prepareDocsGoals(): Promise<void> {
  await inDemo(async (c) => {
    await c.query(
      `insert into engagements (workspace_id, id, brand_id, name, starts_on, ends_on)
       values ($1, $2, $3, $4, '2026-06-01', '2026-11-30')
       on conflict (workspace_id, id) do update
         set name = excluded.name, starts_on = excluded.starts_on, ends_on = excluded.ends_on,
             status = 'active'`,
      [DEMO_WORKSPACE_ID, DOCS_ENGAGEMENT.id, DEMO_BRAND_ID, DOCS_ENGAGEMENT.name],
    );
    await c.query(
      `update efforts set engagement_id = $1
        where brand_id = $2 and origin = 'discovered' and status = 'active'
          and channel in ('paid_search', 'paid_social') and engagement_id is null`,
      [DOCS_ENGAGEMENT.id, DEMO_BRAND_ID],
    );
    await c.query(`delete from targets where engagement_id = $1`, [DOCS_ENGAGEMENT.id]);
    for (const [id, metric, rule, value, visibility, primary] of TARGETS) {
      await c.query(
        `insert into targets (workspace_id, id, brand_id, engagement_id, metric_key, rule, period,
                              visibility, is_primary, reads)
         values ($1, $2, $3, $4, $5, $6, 'month', $7, $8, 'brand')`,
        [
          DEMO_WORKSPACE_ID,
          id,
          DEMO_BRAND_ID,
          DOCS_ENGAGEMENT.id,
          metric,
          rule,
          visibility,
          primary,
        ],
      );
      await c.query(
        `insert into target_versions (workspace_id, target_id, valid_from, value)
         values ($1, $2, '2026-06-01', $3)`,
        [DEMO_WORKSPACE_ID, id, value],
      );
    }
  });
}

/**
 * Sets the demo's own connections' last syncs to 7 AM in New York on the pinned "today" (E2E_NOW).
 * The other specs' fixture connections (ids in the 0e2e range) keep theirs. Not undone: loading
 * the demo again sets them to the time it ran.
 */
export async function pinDemoSyncTimes(): Promise<void> {
  await inDemo(async (c) => {
    await c.query(
      `update sync_state set last_success_at = '2026-12-15T12:00:00Z'
        where last_success_at is not null
          and connection_id::text not like '8d1c3f0e-5a7b-4c2d-9e6f-0e2e%'`,
    );
  });
}

/** Takes out what `prepareDocsGoals` added, the docs report and the assistant's conversations. */
export async function removeDocsFixtures(): Promise<void> {
  await inDemo(async (c) => {
    await c.query(`update efforts set engagement_id = null where engagement_id = $1`, [
      DOCS_ENGAGEMENT.id,
    ]);
    await c.query(`delete from engagements where id = $1`, [DOCS_ENGAGEMENT.id]);
    await removeDocsReport(c);
    // Conversations are their owner's alone (ADR 0024): read as the e2e user.
    await c.query(
      `select set_config('app.user_id', (select id::text from users where email = $1), true)`,
      [E2E_USER.email],
    );
    await c.query(`delete from ai_conversations where brand_id = $1 and title = $2`, [
      DEMO_BRAND_ID,
      DOCS_QUESTION,
    ]);
  });
}

type Client = Parameters<Parameters<typeof inDemo>[0]>[0];

function removeDocsReport(c: Client) {
  return c.query(
    `delete from reports where workspace_id = $1 and brand_id = $2 and name = $3 and not dashboard`,
    [DEMO_WORKSPACE_ID, DEMO_BRAND_ID, DOCS_REPORT],
  );
}

/** Deletes the docs report, so the prepare step makes it fresh from the starter. */
export async function clearDocsReport(): Promise<void> {
  await inDemo(async (c) => {
    await removeDocsReport(c);
  });
}

/** The docs report's id, once the prepare step has made it. */
export async function docsReportId(): Promise<string> {
  let id: string | undefined;
  await inDemo(async (c) => {
    const { rows } = await c.query<{ id: string }>(
      `select id from reports where workspace_id = $1 and brand_id = $2 and name = $3
         and not dashboard order by created_at desc limit 1`,
      [DEMO_WORKSPACE_ID, DEMO_BRAND_ID, DOCS_REPORT],
    );
    id = rows[0]?.id;
  });
  if (!id) throw new Error(`no "${DOCS_REPORT}" report: run the docs-prepare project first`);
  return id;
}
