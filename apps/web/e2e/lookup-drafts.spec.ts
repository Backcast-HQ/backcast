import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type TestInfo } from "@playwright/test";
import { DEMO_BRAND_ID, DEMO_WORKSPACE_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, screenshot, toast, useTheme } from "./support.ts";

// Lookup drafts on the Fields page (ADR 0037): a draft the assistant made, seeded here as its own
// row, opens in the lookup card's draft mode. A new lookup's draft is made only once it's accepted,
// and a discarded one makes nothing; names drafted for a lookup's values are saved with it, and a
// name with a number the check couldn't trace waits for a tick. Each project and theme seeds its
// own drafts and lookups, keyed e2eld_<project>_<theme>…, so none meets another's.
const FIELDS = `/w/demo/b/${DEMO_BRAND_ID}/fields`;
const project = (info: TestInfo) => (info.project.name === "phone" ? "phone" : "desktop");
const keyFor = (info: TestInfo, theme: string, part: string) =>
  `e2eld_${project(info)}_${theme}_${part}`;

const removeOwn = (info: TestInfo) =>
  inDemo(async (c) => {
    await c.query("delete from lookup_tables where key like $1", [`e2eld_${project(info)}_%`]);
  });

async function e2eUser(request: APIRequestContext): Promise<string> {
  const session = (await (await request.get("/api/auth/get-session")).json()) as {
    user?: { id?: string };
  } | null;
  const id = session?.user?.id;
  if (!id) throw new Error("the e2e user isn't signed in");
  return id;
}

/** Stores an open lookup draft for the e2e user, as the assistant's tool would. */
async function seedDraft(
  userId: string,
  payload: unknown,
  summary: string,
  flagged: { field: string; text: string; start: number; end: number }[] = [],
): Promise<string> {
  const id = randomUUID();
  await inDemo(async (c) => {
    await c.query("select set_config('app.user_id', $1, true)", [userId]);
    await c.query(
      `insert into ai_drafts (workspace_id, id, brand_id, created_by, source, kind, payload, summary,
         checks, provider, model, prompt_version)
       values ($1, $2, $3, $4, 'assistant', 'lookup', $5::jsonb, $6, $7::jsonb,
         'openai_compatible', 'e2e-draft', 'e2e')`,
      [
        DEMO_WORKSPACE_ID,
        id,
        DEMO_BRAND_ID,
        userId,
        JSON.stringify(payload),
        summary,
        JSON.stringify({ checked: flagged.length, flagged }),
      ],
    );
  });
  return id;
}

/** A lookup of the brand over GA4's event names, with one entry, as a person made it. */
async function seedLookup(key: string, label: string): Promise<string> {
  const id = randomUUID();
  await inDemo(async (c) => {
    await c.query(
      `insert into lookup_tables (workspace_id, id, brand_id, key, label, source, dimension, fallback)
       values ($1, $2, $3, $4, $5, 'ga4', 'web.event_name', '{"kind":"raw"}'::jsonb)`,
      [DEMO_WORKSPACE_ID, id, DEMO_BRAND_ID, key, label],
    );
    await c.query(
      `insert into lookup_entries (workspace_id, lookup_table_id, key, match_key, value)
       values ($1, $2, 'session_start', 'session_start', 'Visit')`,
      [DEMO_WORKSPACE_ID, id],
    );
  });
  return id;
}

test.beforeEach(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await removeOwn(info);
});

// eslint-disable-next-line no-empty-pattern
test.afterEach(async ({}, info) => {
  await removeOwn(info);
});

for (const theme of ["light", "dark"] as const) {
  test(`a new lookup drafted by AI is made only once it's accepted, in ${theme} mode`, async ({
    page,
    request,
  }, info) => {
    await useTheme(page, theme);
    const user = await e2eUser(request);
    const key = keyFor(info, theme, "new");
    const label = `E2E lookup draft ${project(info)} ${theme}`;
    const id = await seedDraft(
      user,
      {
        mode: "new",
        lookup: {
          key,
          label,
          source: "ga4",
          dimension: "web.event_name",
          fallback: { kind: "raw" },
        },
        entries: [
          { key: "generate_lead", value: "Lead form" },
          { key: "page_view", value: "Page view" },
        ],
      },
      "Names the two events the funnel reads most.",
    );
    // A link with no tab lands on the Lookups tab, its address naming it, with the draft open.
    await page.goto(`${FIELDS}?draft=${id}#lookups`);
    await expect(page).toHaveURL(new RegExp(`${FIELDS}\\?tab=lookups&draft=${id}#lookups$`));
    await expect(
      page
        .getByRole("navigation", { name: "Fields sections" })
        .getByRole("link", { name: "Lookups" }),
    ).toHaveAttribute("aria-current", "page");
    const card = page.getByRole("region", { name: label, exact: true });
    await expect(card).toContainText("AI draft by e2e-draft");
    await expect(card).toContainText("A new lookup with 2 entries.");
    await expect(card.getByLabel("Key", { exact: true })).toHaveValue(key);
    await expect(card.getByLabel("Name, row 2")).toHaveValue("Page view");
    // Nothing is made yet: there's no history, and nothing to download or archive.
    await expect(card.getByRole("button", { name: "Archive" })).toHaveCount(0);
    await card.scrollIntoViewIfNeeded();
    await expectAccessible(page);
    await screenshot(page, info, `lookup-draft-new-${theme}`, { fullPage: false });

    await card.getByLabel("Name, row 2").fill("Page viewed");
    await card.getByRole("button", { name: "Accept" }).click();
    await expect(toast(page)).toHaveText(`Lookup “${label}” accepted and made.`);
    const made = page.getByRole("region", { name: label, exact: true });
    await expect(made.getByText("Change log (1)", { exact: true })).toBeVisible();
    await expect(made.getByText("AI draft", { exact: true })).toHaveCount(0);
    await expect(page.getByText("That draft is gone")).toBeVisible();
  });
}

test("a discarded lookup draft makes nothing", async ({ page, request }, info) => {
  const user = await e2eUser(request);
  const key = keyFor(info, "any", "gone");
  const label = `E2E discarded lookup draft ${project(info)}`;
  const id = await seedDraft(
    user,
    {
      mode: "new",
      lookup: { key, label, source: "ga4", dimension: "web.event_name", fallback: { kind: "raw" } },
      entries: [{ key: "generate_lead", value: "Lead form" }],
    },
    "Names the lead event.",
  );
  await page.goto(`${FIELDS}?draft=${id}#lookups`);
  const card = page.getByRole("region", { name: label, exact: true });
  await card.getByRole("button", { name: "Discard draft" }).click();
  await expect(toast(page)).toHaveText("Draft discarded.");
  await expect(card).toBeHidden();
  await page.goto(`${FIELDS}?tab=lookups`);
  await expect(page.getByText(label)).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`names drafted for a lookup's values are saved with it once accepted, in ${theme} mode`, async ({
    page,
    request,
  }, info) => {
    await useTheme(page, theme);
    const user = await e2eUser(request);
    const label = `E2E lookup names ${project(info)} ${theme}`;
    const lookupId = await seedLookup(keyFor(info, theme, "names"), label);
    const id = await seedDraft(
      user,
      {
        mode: "names",
        lookup_id: lookupId,
        entries: [
          { key: "generate_lead", value: "Lead form" },
          { key: "page_view", value: "Page view 2" },
        ],
      },
      "Names 2 events with no name yet.",
      [
        { field: "summary", text: "2", start: 6, end: 7 },
        { field: "entries.1", text: "2", start: 10, end: 11 },
      ],
    );
    await page.goto(`${FIELDS}?draft=${id}#lookups`);
    const card = page.getByRole("region", { name: label, exact: true });
    await expect(card).toContainText("AI draft by e2e-draft");
    await expect(card).toContainText("Names for 2 values with no name yet");
    await expect(card).toContainText("2 numbers couldn't be checked against the data.");
    // The lookup's own entry, then the drafted names, marked.
    await expect(card.getByLabel("Name, row 1")).toHaveValue("Visit");
    await expect(card.getByLabel("Name, row 3")).toHaveValue("Page view 2");
    await expect(card.getByText("AI draft · a number in it couldn't be checked")).toBeVisible();
    await card.scrollIntoViewIfNeeded();
    await expectAccessible(page);
    await screenshot(page, info, `lookup-draft-names-${theme}`, { fullPage: false });

    // A flagged name left as drafted keeps Accept waiting for a tick.
    await card.getByRole("button", { name: "Accept" }).click();
    await expect(
      card.getByText("Change the flagged names, or tick that you checked them."),
    ).toBeVisible();
    await card.getByRole("checkbox", { name: /I checked the numbers in “Page view 2”/ }).check();
    await card.getByRole("button", { name: "Accept" }).click();
    await expect(toast(page)).toHaveText(`Lookup “${label}” accepted and saved.`);
    const saved = page.getByRole("region", { name: label, exact: true });
    await expect(saved.getByText("Showing 3 of 3 entries.", { exact: true })).toBeVisible();
    await expect(saved.getByRole("button", { name: "Accept" })).toHaveCount(0);
  });
}
