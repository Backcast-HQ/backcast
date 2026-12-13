import { expect, test } from "@playwright/test";
import { expectAccessible, screenshot, useTheme, type Theme } from "./support.ts";

// The shared Select (packages/ui): a native select with the kit's chevron, clear of the border.
// The demo brand's Efforts filters have three of them.

const EFFORTS = "/w/demo/b/8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de002/efforts";

for (const theme of ["light", "dark"] satisfies Theme[]) {
  test(`selects draw their own chevron, clear of the right border, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(EFFORTS);
    const select = page.getByLabel("Channel");
    await expect(select).toBeVisible();
    const box = await select.evaluate((el) => {
      const style = getComputedStyle(el);
      const chevron = el.parentElement?.querySelector("svg");
      const outer = el.getBoundingClientRect();
      const mark = chevron?.getBoundingClientRect();
      return {
        tag: el.tagName,
        appearance: style.appearance,
        paddingRight: parseFloat(style.paddingRight),
        // From the chevron's right edge to the select's.
        gap: mark ? outer.right - mark.right : -1,
        inside: mark ? mark.top >= outer.top && mark.bottom <= outer.bottom : false,
      };
    });
    // Still a native select, with the browser's arrow off and the kit's chevron 12 px in.
    expect(box.tag).toBe("SELECT");
    expect(box.appearance).toBe("none");
    expect(box.paddingRight).toBeGreaterThanOrEqual(36);
    expect(box.gap).toBeCloseTo(12, 0);
    expect(box.inside).toBe(true);
    // Choosing works as ever.
    await select.selectOption({ index: 1 });
    await expect(select).not.toHaveValue("");
    await select.focus();
    await expectAccessible(page);
    await screenshot(page, info, `select-${theme}`, { fullPage: false });
  });
}
