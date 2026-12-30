import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { DOCS_ENGAGEMENT, DOCS_QUESTION, docsReportId } from "./docs-fixtures.ts";
import {
  docsShotFile,
  saveDocsShot,
  type DocsShot,
  type DocsTheme,
  type DocsWidth,
} from "./docs-shots.ts";
import { DOCS_ANSWER, startFakeOpenAI, type FakeOpenAI } from "./fake-openai.ts";
import { clearDemoAiSettings, DEMO_BRAND_ID, withAiSettingsLock } from "./fixtures.ts";
import { clickUntilShown, toast } from "./support.ts";

// The docs site's screenshots (e2e/docs-shots.ts), taken fresh from the demo workspace. Runs only
// with its own config: `pnpm --filter @backcast/web e2e:docs` (playwright.docs.config.ts), whose
// four projects are the two widths in the two themes, never in the PR browser checks.
const BRAND = `/w/demo/b/${DEMO_BRAND_ID}`;

/** The project's width and theme, from its name: `docs-<width>-<theme>`. */
function variant(info: TestInfo): { width: DocsWidth; theme: DocsTheme } {
  const [, width, theme] = info.project.name.split("-");
  if ((width !== "desktop" && width !== "phone") || (theme !== "light" && theme !== "dark")) {
    throw new Error(
      `run the docs screenshots with playwright.docs.config.ts, not ${info.project.name}`,
    );
  }
  return { width, theme };
}

/** Waits for the page to settle, then saves its first screenful as one of the docs' pictures. */
async function shoot(page: Page, info: TestInfo, name: DocsShot): Promise<void> {
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready);
  // Charts draw on the next frames after their data arrives.
  await page.waitForTimeout(500);
  const { width, theme } = variant(info);
  const png = await page.screenshot({ animations: "disabled", caret: "hide" });
  await saveDocsShot(png, docsShotFile(name, width, theme));
}

const h1 = (page: Page, name: string | RegExp) =>
  expect(page.getByRole("heading", { level: 1, name })).toBeVisible();

test("overview", async ({ page }, info) => {
  await page.goto(BRAND);
  await expect(page.getByRole("img", { name: /Revenue/ }).locator("svg")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Spend by platform" })).toBeVisible();
  await shoot(page, info, "overview");
});

test("report", async ({ page }, info) => {
  await page.goto(`${BRAND}/reports/${await docsReportId()}`);
  await h1(page, "Monthly report");
  await expect(page.getByRole("heading", { name: "Targets" })).toBeVisible();
  await shoot(page, info, "report");
});

test("report-builder", async ({ page }, info) => {
  await page.goto(`${BRAND}/reports/${await docsReportId()}/edit`);
  await h1(page, "Edit Monthly report");
  await expect(page.getByRole("heading", { name: "Add to the page" })).toBeVisible();
  // The canvas draws each module on the brand's data after the page loads.
  await expect(page.getByText(/^On the brand's data:/)).toBeVisible();
  await expect(page.getByText(/^Drawing (it|the page) on the brand's data/)).toHaveCount(0);
  await shoot(page, info, "report-builder");
});

test("connections", async ({ page }, info) => {
  await page.goto(`${BRAND}/connections`);
  await h1(page, "Connections");
  await shoot(page, info, "connections");
});

test("engagements", async ({ page }, info) => {
  await page.goto(`${BRAND}/engagements`);
  await h1(page, "Engagements");
  await expect(page.getByRole("link").filter({ hasText: DOCS_ENGAGEMENT.name })).toBeVisible();
  await shoot(page, info, "engagements");
});

test("targets", async ({ page }, info) => {
  await page.goto(`${BRAND}/engagements/${DOCS_ENGAGEMENT.id}`);
  await h1(page, DOCS_ENGAGEMENT.name);
  await expect(page.getByRole("list", { name: "Targets" }).getByRole("listitem")).not.toHaveCount(
    0,
  );
  await shoot(page, info, "targets");
});

test("efforts", async ({ page }, info) => {
  await page.goto(`${BRAND}/efforts?engagement=all`);
  await h1(page, "Efforts");
  await shoot(page, info, "efforts");
});

test("members", async ({ page }, info) => {
  await page.goto("/w/demo/settings/members");
  await h1(page, "Members");
  await shoot(page, info, "members");
});

test.describe("assistant", () => {
  let fake: FakeOpenAI;
  test.beforeAll(async () => {
    fake = await startFakeOpenAI();
  });
  test.afterAll(async () => {
    await fake?.close();
  });

  test("assistant", async ({ page }, info) => {
    // Its time counts the wait for the other three projects' turns.
    test.setTimeout(300_000);
    // The workspace has one set of AI settings: each project takes its turn with them.
    await withAiSettingsLock(async () => {
      await clearDemoAiSettings();
      await page.goto("/w/demo/settings/ai");
      const settings = page.getByRole("dialog").getByRole("form", { name: "AI provider settings" });
      await clickUntilShown(
        page.getByRole("region", { name: "Provider" }).getByRole("button", { name: "Set up" }),
        settings,
      );
      await settings.getByLabel("Provider").selectOption({ label: "OpenAI-compatible" });
      await settings.getByLabel("Base URL").fill(fake.baseUrl);
      await settings.getByLabel("Model").fill("local-model");
      await settings.getByRole("button", { name: "Save" }).click();
      await expect(toast(page)).toHaveText("AI settings saved.");

      await page.goto(BRAND);
      const chat = page.getByRole("dialog", { name: "Assistant" });
      await clickUntilShown(page.getByRole("button", { name: "Assistant", exact: true }), chat);
      const form = chat.getByRole("form", { name: "Ask the assistant" });
      await form.getByRole("textbox").fill(DOCS_QUESTION);
      await form.getByRole("button", { name: "Ask" }).click();
      const answer = chat.getByRole("article", { name: "Answer, written by AI" });
      await expect(answer).toContainText(DOCS_ANSWER, { timeout: 60_000 });
      await shoot(page, info, "assistant");
      await clearDemoAiSettings();
    });
  });
});
