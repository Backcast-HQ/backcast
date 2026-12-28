import { expect, test } from "@playwright/test";
import { removeOutsideRecipients, seedOutsideRecipient } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// The unsubscribe link in email a plugin sends outside a workspace (ADR 0059), as the person who
// got it sees it: signed out, and nothing happens until they press the button.
test.use({ storageState: { cookies: [], origins: [] } });

const kindOf = (project: string) => `e2e-unsubscribe-${project}`;

// Playwright reads fixtures from a destructured first argument, so it must be there, even empty.
// eslint-disable-next-line no-empty-pattern
test.afterAll(async ({}, info) => {
  await removeOutsideRecipients(kindOf(info.project.name));
});

for (const theme of ["light", "dark"] as const) {
  test(`asks first, then unsubscribes, in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    const token = await seedOutsideRecipient(kindOf(info.project.name));
    const res = await page.goto(`/unsubscribe/${token}`);
    expect(res?.headers()).toMatchObject({
      "cache-control": expect.stringContaining("no-store"),
      "referrer-policy": "no-referrer",
      "x-robots-tag": "noindex, nofollow",
    });
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Stop these emails from Demo?",
    );
    await expectAccessible(page);
    await screenshot(page, info, `unsubscribe-${theme}`, { fullPage: false });

    // Opening it, again and by its one-click address, changed nothing.
    await page.goto(`/api/unsubscribe/${token}`);
    await expect(page).toHaveURL(new RegExp(`/unsubscribe/${token}$`));
    await page.getByRole("button", { name: "Unsubscribe" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("You're unsubscribed");
    await expectAccessible(page);
    await screenshot(page, info, `unsubscribe-done-${theme}`, { fullPage: false });
  });
}

test("a mail program's one-click unsubscribe works, with no page and no cookies", async ({
  page,
  request,
}, info) => {
  const token = await seedOutsideRecipient(kindOf(info.project.name));
  const res = await request.post(`/api/unsubscribe/${token}`, {
    form: { "List-Unsubscribe": "One-Click" },
    maxRedirects: 0,
  });
  expect(res.status()).toBe(200);
  await page.goto(`/unsubscribe/${token}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("You're unsubscribed");
});

test("a link that isn't one says so, and stops nothing", async ({ page, request }) => {
  const token = `${"a".repeat(16)}_${"b".repeat(43)}`;
  expect((await page.goto(`/unsubscribe/${token}`))?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("This link doesn't work");
  await expect(page).toHaveTitle("Link not found · Backcast");
  await expectAccessible(page);
  expect((await request.post(`/api/unsubscribe/${token}`)).status()).toBe(404);
});
