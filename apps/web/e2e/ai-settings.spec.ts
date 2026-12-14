import { expect, test, type Page } from "@playwright/test";
import { startFakeOpenAI, type FakeOpenAI } from "./fake-openai.ts";
import { clearDemoAiSettings, makeDemoAdmin, withAiSettingsLock } from "./fixtures.ts";
import { expectAccessible, openMenu, screenshot, toast, useTheme, type Theme } from "./support.ts";

// The demo workspace's AI settings (ADR 0024), as an admin, against a stand-in OpenAI-compatible
// server this spec starts on a free port. The workspace has one set of settings, so each test holds
// a lock the other project's tests wait on, and starts from none.
const AI_PAGE = "/w/demo/settings/ai";
let fake: FakeOpenAI;

test.beforeAll(async ({ request }) => {
  await makeDemoAdmin(request);
  fake = await startFakeOpenAI();
});

test.afterAll(async () => {
  await fake?.close();
});

/** Opens the settings dialog and fills it for the stand-in server. */
async function fillLocal(page: Page, model: string, key?: string) {
  const dialog = page.getByRole("dialog");
  const form = dialog.getByRole("form", { name: "AI provider settings" });
  await form.getByLabel("Provider").selectOption({ label: "OpenAI-compatible" });
  // The presets fill a local server's address; the stand-in has its own.
  await form.getByRole("button", { name: "Ollama" }).click();
  await expect(form.getByLabel("Base URL")).toHaveValue("http://localhost:11434/v1");
  await form.getByLabel("Base URL").fill(fake.baseUrl);
  await form.getByLabel("Model").fill(model);
  if (key !== undefined) await form.getByLabel("API key (optional)").fill(key);
  return form;
}

test("the workspace's Settings links to its AI settings", async ({ page }, info) => {
  await page.goto("/w/demo");
  const nav =
    info.project.name === "phone" ? await openMenu(page) : page.getByRole("complementary");
  await nav.getByRole("link", { name: "Settings", exact: true }).click();
  await page
    .getByRole("navigation", { name: "Settings" })
    .getByRole("link", { name: "AI", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`${AI_PAGE}$`));
  await expect(page.getByRole("heading", { level: 1, name: "AI" })).toBeVisible();
});

for (const theme of ["light", "dark"] satisfies Theme[]) {
  test(`sets up a local model, tests it and saves it, in ${theme} mode`, async ({ page }, info) => {
    await withAiSettingsLock(async () => {
      await clearDemoAiSettings();
      await useTheme(page, theme);
      await page.goto(AI_PAGE);
      const card = page.getByRole("region", { name: "Provider" });
      await expect(card.getByText("Not set up", { exact: true })).toBeVisible();
      await expectAccessible(page);
      await screenshot(page, info, `ai-settings-empty-${theme}`);

      await card.getByRole("button", { name: "Set up" }).click();
      const form = await fillLocal(page, "e2e-tools");
      await form.getByRole("button", { name: "Test connection" }).click();
      await expect(form.getByRole("status")).toContainText("Connected.");
      await expectAccessible(page);
      await screenshot(page, info, `ai-settings-dialog-${theme}`, { fullPage: false });

      await form.getByRole("button", { name: "Save" }).click();
      await expect(toast(page)).toHaveText("Saved the AI settings.");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(card.getByText("Set up", { exact: true })).toBeVisible();
      await expect(card.getByText("OpenAI-compatible")).toBeVisible();
      await expect(card.getByText("e2e-tools")).toBeVisible();
      await expectAccessible(page);
      await screenshot(page, info, `ai-settings-${theme}`);
    });
  });
}

test("never shows the key, and a provider's refusal never repeats it", async ({ page }) => {
  await withAiSettingsLock(async () => {
    await clearDemoAiSettings();
    const bad = `e2e-bad-key-${Date.now()}`;
    const good = `e2e-only-key-${Date.now()}`;
    await page.goto(AI_PAGE);
    const card = page.getByRole("region", { name: "Provider" });

    // A key the stand-in refuses, repeating it: only the app's own words reach the page.
    await card.getByRole("button", { name: "Set up" }).click();
    let form = await fillLocal(page, "e2e-tools", bad);
    await form.getByRole("button", { name: "Test connection" }).click();
    await expect(form.getByRole("status")).toContainText("The provider refused the key.");
    expect(await page.content()).not.toContain(bad);

    // A model that answers without calling a tool is called out.
    await form.getByLabel("Model").fill("e2e-text");
    await form.getByLabel("API key (optional)").fill(good);
    await form.getByRole("button", { name: "Test connection" }).click();
    await expect(form.getByRole("status")).toContainText("without calling a tool");
    expect(fake.authorizations).toContain(`Bearer ${good}`);

    await form.getByLabel("Model").fill("e2e-tools");
    await form.getByRole("button", { name: "Save" }).click();
    await expect(toast(page)).toHaveText("Saved the AI settings.");
    await expect(card.getByText("Saved, encrypted")).toBeVisible();
    expect(await page.content()).not.toContain(good);

    // The saved key is kept for the same endpoint: the test sends it again.
    await card.getByRole("button", { name: "Change" }).click();
    form = page.getByRole("dialog").getByRole("form", { name: "AI provider settings" });
    await expect(form.getByLabel("API key (optional)")).toHaveValue("");
    await expect(form.getByText("A key is saved. Leave this blank to keep it.")).toBeVisible();
    fake.authorizations.length = 0;
    await form.getByRole("button", { name: "Test connection" }).click();
    await expect(form.getByRole("status")).toContainText("Connected.");
    expect(fake.authorizations).toEqual([`Bearer ${good}`]);

    // Another provider, with the key left blank: the saved key isn't carried over.
    await form.getByLabel("Provider").selectOption({ label: "Anthropic" });
    await form.getByLabel("Base URL (optional)").fill("");
    await form.getByLabel("Model").fill("a-model");
    // The browser would ask for the key itself; submit past that to see the server refuse too.
    await form.getByLabel("API key").evaluate((el) => el.removeAttribute("required"));
    await form.getByRole("button", { name: "Save" }).click();
    await expect(form.getByText(/Enter the API key/).first()).toBeVisible();
    await form.getByRole("button", { name: "Cancel" }).click();
    expect(await page.content()).not.toContain(good);
  });
});

test("removes the settings", async ({ page }) => {
  await withAiSettingsLock(async () => {
    await clearDemoAiSettings();
    await page.goto(AI_PAGE);
    const card = page.getByRole("region", { name: "Provider" });
    await card.getByRole("button", { name: "Set up" }).click();
    const form = await fillLocal(page, "e2e-tools");
    await form.getByRole("button", { name: "Save" }).click();
    await expect(toast(page)).toHaveText("Saved the AI settings.");

    await card.getByRole("button", { name: "Remove" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove settings" }).click();
    await expect(toast(page)).toHaveText("Removed the AI settings.");
    await expect(card.getByText("Not set up", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Provider" })).toBeFocused();
  });
});
