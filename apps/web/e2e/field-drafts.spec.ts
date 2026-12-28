import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type TestInfo } from "@playwright/test";
import { DEMO_BRAND_ID, DEMO_WORKSPACE_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, screenshot, toast, useTheme } from "./support.ts";

// Field drafts on the Fields page (ADR 0037): a draft the assistant made, seeded here as its own
// row, opens above the fields with Review and accept, which opens the field editor filled in. A new
// field is added only once it's accepted, and a change is saved only then; a discarded draft
// changes nothing, and a change to a field someone saved since can only be discarded. Each project
// and theme seeds its own fields, keyed e2efd_<project>_<theme>…, so none meets another's.
const FIELDS = `/w/demo/b/${DEMO_BRAND_ID}/fields`;
const project = (info: TestInfo) => (info.project.name === "phone" ? "phone" : "desktop");
const keyFor = (info: TestInfo, theme: string, part: string) =>
  `e2efd_${project(info)}_${theme}_${part}`;

const removeOwn = (info: TestInfo) =>
  inDemo(async (c) => {
    await c.query("delete from custom_dimensions where workspace_id = $1 and key like $2", [
      DEMO_WORKSPACE_ID,
      `e2efd_${project(info)}_%`,
    ]);
  });

async function e2eUser(request: APIRequestContext): Promise<string> {
  const session = (await (await request.get("/api/auth/get-session")).json()) as {
    user?: { id?: string };
  } | null;
  const id = session?.user?.id;
  if (!id) throw new Error("the e2e user isn't signed in");
  return id;
}

/** A field's rules: brand campaigns, then Meta's, then everything else. */
const field = (key: string, label: string, then = "Brand search") => ({
  key,
  label,
  rules: [
    { when: [{ field: "campaign_name", op: "contains", value: "brand" }], then: { value: then } },
    { when: [{ field: "platform", op: "is", value: "meta" }], then: { value: "Paid social" } },
  ],
  fallback: { value: "Other" },
});

/** The brand's own field, as a person saved it. Returns its id. */
async function seedField(key: string, label: string): Promise<string> {
  const id = randomUUID();
  const f = field(key, label);
  await inDemo(async (c) => {
    await c.query(
      `insert into custom_dimensions (workspace_id, id, brand_id, key, label, rules, fallback)
       values ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb)`,
      [
        DEMO_WORKSPACE_ID,
        id,
        DEMO_BRAND_ID,
        key,
        label,
        JSON.stringify(f.rules),
        JSON.stringify(f.fallback),
      ],
    );
  });
  return id;
}

/**
 * Stores an open field draft for the e2e user, as the assistant's tool would: a change names the
 * field it changes and the updated_at it was drafted against.
 */
async function seedDraft(
  userId: string,
  kind: "field" | "field_change",
  payload: unknown,
  summary: string,
  flagged: { field: string; text: string; start: number; end: number }[] = [],
  subjectId: string | null = null,
): Promise<string> {
  const id = randomUUID();
  await inDemo(async (c) => {
    await c.query("select set_config('app.user_id', $1, true)", [userId]);
    await c.query(
      `insert into ai_drafts (workspace_id, id, brand_id, created_by, source, kind, payload, summary,
         checks, provider, model, prompt_version, subject_id, subject_seen)
       values ($1, $2, $3, $4, 'assistant', $5, $6::jsonb, $7, $8::jsonb,
         'openai_compatible', 'e2e-draft', 'e2e', $9::uuid,
         (select updated_at from custom_dimensions where id = $9::uuid))`,
      [
        DEMO_WORKSPACE_ID,
        id,
        DEMO_BRAND_ID,
        userId,
        kind,
        JSON.stringify(payload),
        summary,
        JSON.stringify({ checked: flagged.length, flagged }),
        subjectId,
      ],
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
  test(`a new field drafted by AI is added only once it's accepted, in ${theme} mode`, async ({
    page,
    request,
  }, info) => {
    await useTheme(page, theme);
    const user = await e2eUser(request);
    const key = keyFor(info, theme, "new");
    const label = `E2E field draft ${project(info)} ${theme}`;
    const id = await seedDraft(
      user,
      "field",
      field(key, label, "Top 10 brand"),
      "Sorts campaigns into brand search, paid social and the rest.",
      [{ field: "rules.0", text: "10", start: 4, end: 6 }],
    );
    // A link with a tab of another kind lands on Fields, where the draft opens.
    await page.goto(`${FIELDS}?tab=lookups&draft=${id}#field-draft`);
    await expect(page).toHaveURL(new RegExp(`${FIELDS}\\?draft=${id}#field-draft$`));
    const panel = page.getByRole("region", { name: `New field: ${label}`, exact: true });
    await expect(panel).toContainText("AI draft by e2e-draft");
    await expect(panel).toContainText("1 number couldn't be checked against the data.");
    await expect(panel).toContainText("Campaign name contains “brand” → “Top 10 brand”");
    await expect(panel).toContainText("Otherwise: “Other”");
    // Nothing is added yet.
    await expect(page.getByRole("region", { name: label, exact: true })).toHaveCount(0);
    await panel.scrollIntoViewIfNeeded();
    await expectAccessible(page);
    await screenshot(page, info, `field-draft-new-${theme}`, { fullPage: false });

    await panel.getByRole("button", { name: "Review and accept" }).click();
    const editor = page.getByRole("dialog", { name: "Review the draft" });
    await expect(editor.getByLabel("Name", { exact: true })).toHaveValue(label);
    await expect(editor.getByLabel("Key", { exact: true })).toHaveValue(key);
    await expect(editor.getByRole("region", { name: "Preview" })).toBeVisible();
    // A flagged value left as drafted keeps Accept waiting for a tick.
    await editor.getByRole("button", { name: "Accept" }).click();
    await expect(
      editor.getByText("Change the flagged text, or tick that you checked the numbers in it."),
    ).toBeVisible();
    await editor.getByRole("checkbox", { name: /I checked the numbers in “Top 10 brand”/ }).check();
    await editor.getByRole("button", { name: "Accept" }).click();
    await expect(toast(page)).toHaveText(`Field “${label}” accepted and added.`);
    await expect(panel).toBeHidden();
    await expect(page).not.toHaveURL(/draft=/);
    await expect(page.getByRole("region", { name: label, exact: true })).toBeVisible();
    await expect(page.getByText("That draft is gone")).toHaveCount(0);
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`a change to a field drafted by AI is saved only once it's accepted, in ${theme} mode`, async ({
    page,
    request,
  }, info) => {
    await useTheme(page, theme);
    const user = await e2eUser(request);
    const key = keyFor(info, theme, "change");
    const label = `E2E field change ${project(info)} ${theme}`;
    const fieldId = await seedField(key, label);
    const id = await seedDraft(
      user,
      "field_change",
      { ...field(key, label), fallback: { value: "Unsorted" } },
      "Names what no rule catches, so it stands out in reports.",
      [],
      fieldId,
    );
    await page.goto(`${FIELDS}?draft=${id}#field-draft`);
    const panel = page.getByRole("region", { name: `Change to ${label}`, exact: true });
    await expect(panel).toContainText("AI draft by e2e-draft");
    await expect(panel.getByRole("heading", { name: `Rules now: ${label}` })).toBeVisible();
    await expect(panel.getByRole("heading", { name: `As drafted: ${label}` })).toBeVisible();
    await expect(panel).toContainText("Otherwise: “Unsorted”");
    const card = page.getByRole("region", { name: label, exact: true });
    // Nothing is saved yet: the field still answers Other.
    await card.getByText("2 rules").click();
    await expect(card).toContainText("Otherwise: “Other”");
    await panel.scrollIntoViewIfNeeded();
    await expectAccessible(page);
    await screenshot(page, info, `field-draft-change-${theme}`, { fullPage: false });

    await panel.getByRole("button", { name: "Review and accept" }).click();
    const editor = page.getByRole("dialog", { name: "Review the draft" });
    await expect(editor.getByLabel("Key", { exact: true })).toHaveValue(key);
    await expect(editor.getByLabel("Key", { exact: true })).toHaveAttribute("readonly", "");
    await editor.getByRole("button", { name: "Accept" }).click();
    await expect(toast(page)).toHaveText(`Field “${label}” accepted and saved.`);
    await expect(panel).toBeHidden();
    await expect(page).not.toHaveURL(/draft=/);
    await card.getByText("2 rules").click();
    await expect(card).toContainText("Otherwise: “Unsorted”");
  });
}

test("a discarded field draft adds nothing", async ({ page, request }, info) => {
  const user = await e2eUser(request);
  const key = keyFor(info, "any", "gone");
  const label = `E2E discarded field draft ${project(info)}`;
  const id = await seedDraft(user, "field", field(key, label), "Sorts campaigns by channel.");
  await page.goto(`${FIELDS}?draft=${id}#field-draft`);
  const panel = page.getByRole("region", { name: `New field: ${label}`, exact: true });
  await panel.getByRole("button", { name: "Discard draft" }).click();
  await expect(toast(page)).toHaveText("Draft discarded.");
  await expect(panel).toBeHidden();
  await page.goto(`${FIELDS}?draft=${id}`);
  await expect(page.getByText("That draft is gone")).toBeVisible();
  await expect(page.getByRole("region", { name: label, exact: true })).toHaveCount(0);
});

test("a change to a field saved since its draft can only be discarded", async ({
  page,
  request,
}, info) => {
  const user = await e2eUser(request);
  const key = keyFor(info, "any", "stale");
  const label = `E2E stale field change ${project(info)}`;
  const fieldId = await seedField(key, label);
  const id = await seedDraft(
    user,
    "field_change",
    { ...field(key, label), label: `${label} (AI)` },
    "Renames the field.",
    [],
    fieldId,
  );
  // Someone saves the field after the draft was made.
  await inDemo(async (c) => {
    await c.query(
      "update custom_dimensions set updated_at = updated_at + interval '1 minute' where id = $1",
      [fieldId],
    );
  });
  await page.goto(`${FIELDS}?draft=${id}#field-draft`);
  const panel = page.getByRole("region", { name: `Change to ${label}`, exact: true });
  await expect(panel).toContainText("This field changed since the draft was made");
  await expect(panel.getByRole("button", { name: "Review and accept" })).toHaveCount(0);
  await panel.getByRole("button", { name: "Discard draft" }).click();
  await expect(toast(page)).toHaveText("Draft discarded.");
  await expect(panel).toBeHidden();
  await expect(page.getByRole("region", { name: label, exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: `${label} (AI)`, exact: true })).toHaveCount(0);
});
