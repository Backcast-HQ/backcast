import { expect, test, type Page } from "@playwright/test";
import { CHAT_ANSWER, startFakeOpenAI, type FakeOpenAI } from "./fake-openai.ts";
import {
  clearDemoAiSettings,
  DEMO_BRAND_ID,
  makeDemoAdmin,
  withAiSettingsLock,
} from "./fixtures.ts";
import {
  appMenu,
  clickUntilShown,
  expectAccessible,
  screenshot,
  toast,
  useTheme,
  type Theme,
} from "./support.ts";

// The demo brand's assistant (ADR 0024, amended): a launcher on every brand page that opens the
// chat over the page, as an admin, answered by a stand-in OpenAI-compatible server this spec
// starts on a free port. The workspace has one set of AI settings, so each test holds the lock the
// AI settings spec takes, and sets the stand-in up itself.
const BRAND = `/w/demo/b/${DEMO_BRAND_ID}`;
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

const launcher = (page: Page) => page.getByRole("button", { name: "Assistant", exact: true });
const panel = (page: Page) => page.getByRole("dialog", { name: "Assistant" });

test("is a launcher on the brand's pages, not a page in its menu", async ({ page }) => {
  await withAiSettingsLock(async () => {
    await clearDemoAiSettings();
    await page.goto(BRAND);
    const menu = await appMenu(page);
    await expect(menu.getByRole("link", { name: "Assistant", exact: true })).toHaveCount(0);
    await page.keyboard.press("Escape");
    // On another of the brand's pages too, and not on the workspace's own pages.
    await page.goto(`${BRAND}/efforts`);
    await expect(launcher(page)).toBeVisible();
    await page.goto("/w/demo");
    await expect(launcher(page)).toHaveCount(0);
  });
});

test("says the assistant isn't set up, and links an admin to set it up", async ({ page }, info) => {
  await withAiSettingsLock(async () => {
    await clearDemoAiSettings();
    await page.goto(BRAND);
    await clickUntilShown(launcher(page), panel(page));
    await expect(panel(page)).toBeVisible();
    // Full screen and modal on a phone; a floating panel beside the page from 640px.
    const modal = await panel(page).evaluate((d) => d.matches(":modal"));
    expect(modal).toBe(info.project.name === "phone");
    await expect(
      panel(page).getByRole("heading", { name: "The assistant isn’t set up" }),
    ).toBeVisible();
    await expect(panel(page).getByRole("link", { name: "Set it up" })).toHaveAttribute(
      "href",
      "/w/demo/settings/ai",
    );
    await expectAccessible(page);
    // Escape closes it and puts focus back on the launcher.
    await page.keyboard.press("Escape");
    await expect(panel(page)).toBeHidden();
    await expect(launcher(page)).toBeFocused();
  });
});

test("sends the old Assistant page's address to the launcher, open", async ({ page }) => {
  await withAiSettingsLock(async () => {
    await clearDemoAiSettings();
    await page.goto(`${BRAND}/assistant`);
    await expect(panel(page)).toBeVisible();
    // The address loses the parameter, so a reload doesn't open it again.
    await expect(page).toHaveURL(new RegExp(`${BRAND}$`));
  });
});

test("keeps a late answer to a replaced chat out of the new one", async ({ page }, info) => {
  await withAiSettingsLock(async () => {
    await clearDemoAiSettings();
    await setUpChatModel(page);
    await page.goto(BRAND);
    await clickUntilShown(launcher(page), panel(page));
    const chat = panel(page);
    const form = chat.getByRole("form", { name: "Ask the assistant" });
    const answer = chat.getByRole("article", { name: "Answer, written by AI" });
    // A first question opens a conversation, with its title and Delete.
    const question = `Late answer (${info.project.name}, ${Date.now()})`;
    await form.getByRole("textbox").fill(question);
    await form.getByRole("button", { name: "Ask" }).click();
    await expect(answer).toHaveCount(1, { timeout: 60_000 });
    await expect(chat.getByRole("heading", { name: question })).toBeVisible();

    // The follow-up is held until New has been chosen.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let answered = () => {};
    const done = new Promise<void>((resolve) => (answered = resolve));
    await page.route("**/api/assistant", async (route) => {
      await held;
      const response = await route.fetch();
      await route.fulfill({ response });
      answered();
    });
    await form.getByRole("textbox").fill("And the week before?");
    await form.getByRole("button", { name: "Ask" }).click();
    await expect(chat.getByRole("status")).toContainText("Working on it");
    await chat.getByRole("button", { name: "New" }).click();
    release();
    await done;
    await page.unroute("**/api/assistant");
    // A round trip after the late answer was delivered, so the checks below see what it did:
    // the list, reloaded by Conversations.
    const listed = page.waitForResponse((r) => r.url().includes("/api/assistant/conversations"));
    await chat.getByRole("button", { name: "Conversations" }).click();
    await listed;
    const item = chat
      .getByRole("navigation", { name: "Your conversations" })
      .getByRole("button", { name: question });
    await expect(item).toBeVisible();
    // Its conversation isn't the one open.
    await expect(item).not.toHaveAttribute("aria-current", "true");

    // The new chat stays new: the late answer names no conversation here, so there's no title,
    // no Delete pointing at the hidden one, and no answer.
    await chat.getByRole("button", { name: "Conversations" }).click();
    await expect(form).toBeVisible();
    await expect(answer).toHaveCount(0);
    await expect(chat.getByRole("heading", { name: question })).toHaveCount(0);
    await expect(chat.getByRole("button", { name: "Delete" })).toHaveCount(0);
    // The answer was still saved, in its own conversation.
    await chat.getByRole("button", { name: "Conversations" }).click();
    await item.click();
    await expect(answer).toHaveCount(2);
  });
});

for (const theme of ["light", "dark"] satisfies Theme[]) {
  test(`answers with the page's period, marks a number it couldn't check, and deletes the conversation, in ${theme} mode`, async ({
    page,
  }, info) => {
    await withAiSettingsLock(async () => {
      await clearDemoAiSettings();
      await useTheme(page, theme);
      await setUpChatModel(page);
      const c = encodeURIComponent(JSON.stringify({ dates: "last_7_days" }));
      await page.goto(`${BRAND}?c=${c}`);
      await clickUntilShown(launcher(page), panel(page));
      const chat = panel(page);
      await expect(chat.getByText("Ask about")).not.toHaveCount(0);
      // The box has focus, ready to type.
      await expect(chat.getByRole("textbox")).toBeFocused();
      await expectAccessible(page);
      await screenshot(page, info, `assistant-empty-${theme}`, { fullPage: false });

      const question = `How many orders? (${info.project.name}, ${theme}, ${Date.now()})`;
      const form = chat.getByRole("form", { name: "Ask the assistant" });
      await form.getByRole("textbox").fill(question);
      const asked = fake.systems.length;
      await form.getByRole("button", { name: "Ask" }).click();

      const answer = chat.getByRole("article", { name: "Answer, written by AI" });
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
      // The model was told the page it was asked from, and the period that page shows.
      const system = fake.systems.slice(asked)[0] ?? "";
      expect(system).toContain('"page":"Overview","period":{"from":');
      // The conversation is headed by its question, and lists under the person's own.
      await expect(chat.getByRole("heading", { name: question })).toBeVisible();
      await expectAccessible(page);
      await screenshot(page, info, `assistant-answer-${theme}`, { fullPage: false });
      await chat.getByRole("button", { name: "Conversations" }).click();
      const list = chat.getByRole("navigation", { name: "Your conversations" });
      await expect(list.getByRole("button", { name: question })).toHaveAttribute(
        "aria-current",
        "true",
      );
      await list.getByRole("button", { name: question }).click();
      await expect(answer).toBeVisible();

      // It goes with the person to the brand's other pages, as it was.
      await chat.getByRole("button", { name: "Close the assistant" }).click();
      await page.goto(`${BRAND}/efforts`);
      await clickUntilShown(launcher(page), panel(page));
      await chat.getByRole("button", { name: "Conversations" }).click();
      await list.getByRole("button", { name: question }).click();
      await expect(answer).toContainText("Written by AI · e2e-chat · Draft");

      // Deleting it is for good, after a confirmation.
      await chat.getByRole("button", { name: "Delete" }).click();
      const dialog = page.getByRole("dialog", { name: "Delete this conversation?" });
      await expectAccessible(page);
      await screenshot(page, info, `assistant-delete-${theme}`, { fullPage: false });
      await dialog.getByRole("button", { name: "Delete" }).click();
      await expect(dialog).toBeHidden();
      // The chat stays open, on a new conversation.
      await expect(chat).toBeVisible();
      await expect(chat.getByRole("heading", { name: question })).toHaveCount(0);
      await chat.getByRole("button", { name: "Conversations" }).click();
      await expect(list.getByRole("button", { name: question })).toHaveCount(0);
    });
  });
}
