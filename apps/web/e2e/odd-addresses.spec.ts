import { expect } from "@playwright/test";
import { test } from "./sign-in-fixtures.ts";
import { DEMO_BRAND_ID, makeDemoAdmin } from "./fixtures.ts";

// A page that looks a word from its address up in a table shows only what the table has: `constructor` is
// something every object has, and a function, which breaks the page that shows it (lib/own-value.ts).
const CONNECTIONS = `/w/demo/b/${DEMO_BRAND_ID}/connections`;

test.beforeAll(({ request }) => makeDemoAdmin(request));

for (const [name, path] of [
  ["Google connect", `${CONNECTIONS}/new/google?`],
  ["Integrations", "/w/demo/settings/integrations?"],
  ["the sign-in form for one platform", `${CONNECTIONS}/new?provider=ga4&`],
] as const) {
  test(`${name} takes no word but its own from its address`, async ({ page }) => {
    const read = async (word: string) => {
      const res = await page.goto(`${path}oauth=${word}`);
      expect(res?.status(), word).toBe(200);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      // What the page says about the word, and not all of it: other specs add apps meanwhile.
      return page.getByRole("main").getByRole("status").allInnerTexts();
    };
    const plain = await read("");
    expect(await read("denied")).toEqual(
      expect.arrayContaining([expect.stringContaining("Sign-in was canceled")]),
    );
    for (const word of ["constructor", "toString", "made_up"]) {
      expect(await read(word), word).toEqual(plain);
    }
  });
}
