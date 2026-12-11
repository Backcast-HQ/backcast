import { expect, test, type Page } from "@playwright/test";
import { CHAT_ANSWER, startFakeOpenAI, type FakeOpenAI } from "./fake-openai.ts";
import {
  clearDemoAiSettings,
  DEMO_BRAND_ID,
  makeDemoAdmin,
  withAiSettingsLock,
} from "./fixtures.ts";
import { appMenu, expectAccessible, screenshot, toast, useTheme, type Theme } from "./support.ts";

// The demo brand's assistant (ADR 0024), as an admin, answered by a stand-in OpenAI-compatible
// server this spec starts on a free port. The workspace has one set of AI settings, so each test
// holds the lock the AI settings spec takes, and sets the stand-in up itself.
const PANEL = `/w/demo/b/${DEMO_BRAND_ID}/assistant`;
let fake: FakeOpenAI;

test.beforeAll(async ({ request }) => {
  await makeDemoAdmin(request);
  fake = await startFakeOpenAI();
});

test.afterAll(async () => {
  await fake?.close();
});

/** Sets the workspace up to answer with the stand-in's `e2e-chat` model. */
async function setUpChatModel(page: Page) {
  await page.goto("/w/demo/settings/ai");
  await page
    .getByRole("region", { name: "Provider" })
    .getByRole("button", { name: "Set up" })
    .click();
  const form = page.getByRole("dialog").getByRole("form", { name: "AI provider settings" });
  await form.getByLabel("Provider").selectOption({ label: "OpenAI-compatible" });
  await form.getByLabel("Base URL").fill(fake.baseUrl);
  await form.getByLabel("Model").fill("e2e-chat");
  await form.getByRole("button", { name: "Save" }).click();
  await expect(toast(page)).toHaveText("Saved the AI settings.");
}

test("says the assistant isn't set up, and links an admin to set it up", async ({ page }) => {
  await withAiSettingsLock(async () => {
    await clearDemoAiSettings();
    await page.goto(`/w/demo/b/${DEMO_BRAND_ID}`);
    // The brand's pages are in the menu: the sidebar, or on a phone the menu panel.
    const menu = await appMenu(page);
    await menu.getByRole("link", { name: "Assistant", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${PANEL}$`));
    await expect(page.getByRole("heading", { name: "The assistant isn't set up" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Set it up" })).toHaveAttribute(
      "href",
      "/w/demo/settings/ai",
    );
    await expectAccessible(page);
  });
});

for (const theme of ["light", "dark"] satisfies Theme[]) {
  test(`answers, marks a number it couldn't check, and deletes the conversation, in ${theme} mode`, async ({
    page,
  }, info) => {
    await withAiSettingsLock(async () => {
      await clearDemoAiSettings();
      await useTheme(page, theme);
      await setUpChatModel(page);
      await page.goto(PANEL);
      await expect(page.getByText("Ask about")).not.toHaveCount(0);
      await expectAccessible(page);
      await screenshot(page, info, `assistant-empty-${theme}`);

      const question = `How many orders last month? (${info.project.name}, ${theme}, ${Date.now()})`;
      const form = page.getByRole("form", { name: "Ask the assistant" });
      await form.getByRole("textbox").fill(question);
      await form.getByRole("button", { name: "Ask" }).click();

      const answer = page.getByRole("article", { name: "Answer, written by AI" });
      // The flagged number carries words for a screen reader, so the text is read either side of it.
      for (const part of CHAT_ANSWER.split("4242")) await expect(answer).toContainText(part.trim());
      await expect(answer).toContainText("Written by AI · e2e-chat · Draft");
      // The number no tool returned is marked in place, and the answer says so.
      await expect(answer.locator("mark")).toContainText("4242");
      await expect(answer).toContainText("1 number couldn't be checked against the data.");
      // The tool calls are disclosed: which tool ran, with what input.
      await answer.getByText("1 tool call").click();
      await expect(answer).toContainText("Reading the brand");
      await expect(answer.locator("code")).toContainText("list_brands {}");
      // The new conversation opens at its own address, and lists under the person's own.
      await expect(page).toHaveURL(/\?c=[0-9a-f-]{36}$/);
      const list = page.getByRole("navigation", { name: "Your conversations" });
      await expect(list.getByRole("link", { name: question })).toHaveAttribute(
        "aria-current",
        "page",
      );
      await expectAccessible(page);
      await screenshot(page, info, `assistant-answer-${theme}`);

      // Deleting it is for good, after a confirmation.
      await page.getByRole("button", { name: "Delete" }).click();
      const dialog = page.getByRole("dialog", { name: "Delete this conversation?" });
      await expectAccessible(page);
      await screenshot(page, info, `assistant-delete-${theme}`, { fullPage: false });
      await dialog.getByRole("button", { name: "Delete" }).click();
      await expect(page).toHaveURL(new RegExp(`${PANEL}$`));
      await expect(list.getByRole("link", { name: question })).toHaveCount(0);
    });
  });
}
