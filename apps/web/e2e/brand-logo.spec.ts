import { randomBytes } from "node:crypto";
import { deflateSync } from "node:zlib";
import { expect, test, type Page } from "@playwright/test";
import {
  DEMO_BRAND_ID,
  DEMO_WORKSPACE_ID,
  inDemo,
  makeDemoAdmin,
  removeSeededReport,
  seedBrandLink,
  seedReportLink,
} from "./fixtures.ts";
import { appMenu, expectAccessible, expectFocusKept, toast, useTheme } from "./support.ts";

// A brand's logo (ADR 0029). Every test changes the demo brand's logo, which the phone and desktop
// projects share, so the file runs in the desktop project only, one test at a time, and the
// accessibility test takes both widths itself.
const BRAND = `/w/demo/b/${DEMO_BRAND_ID}`;
const SETTINGS = `${BRAND}/settings`;
const LABEL = "E2E logo ";
const WIDTHS = { phone: { width: 375, height: 812 }, desktop: { width: 1280, height: 900 } };

test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ request }, info) => {
  test.skip(info.project.name !== "desktop", "the demo brand's logo is shared by every project");
  await makeDemoAdmin(request);
});

// Every other spec expects the demo brand with no logo, and no links of this spec's.
test.afterEach(async () => {
  await inDemo(async (c) => {
    await c.query("delete from brand_logos where workspace_id = $1 and brand_id = $2", [
      DEMO_WORKSPACE_ID,
      DEMO_BRAND_ID,
    ]);
    await c.query("update brands set logo_background = null where workspace_id = $1 and id = $2", [
      DEMO_WORKSPACE_ID,
      DEMO_BRAND_ID,
    ]);
    await c.query(
      "update share_links set revoked_at = now() where workspace_id = $1 and starts_with(label, $2) and revoked_at is null",
      [DEMO_WORKSPACE_ID, LABEL],
    );
  });
});

/** A real PNG of one color, `width` by `height`, that a browser draws. */
function png(width: number, height: number, rgb: readonly [number, number, number]): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const byte of b) c = (crcTable[(c ^ byte) & 0xff] as number) ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc(body));
    return Buffer.concat([head, body, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array(width).fill(rgb).flat())]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.concat(Array(height).fill(row)))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Uploads a logo on the settings page, clicking again if the page hadn't hydrated. */
async function upload(page: Page, name: string, buffer: Buffer, mimeType: string): Promise<void> {
  await page.getByLabel(/^(Logo file|Replace the logo)$/).setInputFiles({ name, mimeType, buffer });
  await page.getByRole("button", { name: "Save logo" }).click();
}

const SAFE_HEADERS = {
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; sandbox",
  "cross-origin-resource-policy": "same-origin",
};

test("an admin uploads a logo, which the menu, brands list and share links show", async ({
  page,
  browser,
}) => {
  await page.goto(SETTINGS);
  await expect(page.getByText("No logo yet")).toBeVisible();
  await upload(page, "logo.png", png(120, 40, [31, 74, 63]), "image/png");
  await expect(toast(page)).toContainText("Logo saved.");
  const shown = page.getByRole("img", { name: "The brand's logo" });
  await expect(shown).toBeVisible();

  // The team's URL carries the hash and keeps; another hash gets nothing.
  const src = (await shown.getAttribute("src")) ?? "";
  expect(src).toMatch(new RegExp(`^${BRAND}/logo/[0-9a-f]{64}$`));
  const res = await page.request.get(src);
  expect(res.status()).toBe(200);
  expect(res.headers()).toMatchObject({
    ...SAFE_HEADERS,
    "content-type": "image/png",
    "cache-control": "private, max-age=31536000, immutable",
  });
  const wrong = await page.request.get(`${BRAND}/logo/${"0".repeat(64)}`);
  expect(wrong.status()).toBe(404);
  expect(wrong.headers()["cache-control"]).toBe("no-store");

  // The menu's brand and the brands list show it.
  await expect((await appMenu(page)).locator(`img[src="${src}"]`)).toHaveCount(1);
  await page.goto("/w/demo");
  await expect(page.getByRole("main").locator(`img[src="${src}"]`)).toHaveCount(1);

  // A share link shows it through its own route, never kept.
  await page.goto(BRAND);
  // Brands no longer make share links (reports do), but one sent earlier still opens and wears
  // the brand's theme, so the test seeds one.
  const path = await seedBrandLink(
    "brand_overview",
    { range: "last-28", compare: "previous_period", metric: null },
    `${LABEL}${randomBytes(3).toString("hex")}`,
  );
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const reader = await context.newPage();
  await reader.goto(path);
  await expect(reader.locator(`img[src="${path}/logo"]`)).toHaveCount(1);
  const shared = await reader.request.get(`${path}/logo`);
  expect(shared.status()).toBe(200);
  expect(shared.headers()).toMatchObject({ ...SAFE_HEADERS, "cache-control": "private, no-store" });
  const made = await reader.request.get(`/r/${"a".repeat(16)}_${"b".repeat(43)}/logo`);
  expect(made.status()).toBe(404);
  await context.close();

  // Removing it brings the initials back.
  await page.goto(SETTINGS);
  // By keyboard: focus moves to the heading above, and only a keyboard press scrolls to it.
  await page.getByRole("button", { name: "Remove logo" }).press("Enter");
  await expect(toast(page)).toContainText("Logo removed.");
  await expectFocusKept(page);
  await expect(page.getByText("No logo yet")).toBeVisible();
  expect((await page.request.get(src)).status()).toBe(404);
});

test("a saved report's share link shows the brand's logo", async ({ page, browser }) => {
  await page.goto(SETTINGS);
  await upload(page, "logo.png", png(160, 48, [22, 48, 42]), "image/png");
  await expect(toast(page)).toContainText("Logo saved.");
  const { path, reportId } = await seedReportLink(`${LABEL}report ${Date.now()}`, {
    version: 1,
    controls: [
      { id: "range", type: "date_range", default: "last_month", interactive: true },
      { id: "compare", type: "compare", default: "none", interactive: true },
    ],
    tabs: [{ id: "t", name: "Notes", modules: [{ id: "a", type: "text", body: "Hello." }] }],
  });
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    const reader = await context.newPage();
    await reader.goto(path);
    await expect(reader.locator(`img[src="${path}/logo"]`)).toHaveCount(1);
  } finally {
    await context.close();
    await removeSeededReport(reportId);
  }
});

test("an SVG, or a file that isn't an image, is refused", async ({ page }) => {
  await page.goto(SETTINGS);
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>');
  await upload(page, "logo.png", svg, "image/png");
  await expect(page.locator("#logo-error")).toContainText("SVG isn't accepted");
  await expect(page.getByText("No logo yet")).toBeVisible();

  // Over 512 KB is refused before it's sent: a body that big never reaches the server's check.
  await page.getByLabel("Logo file").setInputFiles({
    name: "big.png",
    mimeType: "image/png",
    buffer: Buffer.concat([png(64, 64, [0, 0, 0]), Buffer.alloc(1_500_000)]),
  });
  await expect(page.locator("#logo-error")).toContainText("over 512 KB");
  await expect(page.getByRole("button", { name: "Save logo" })).toBeDisabled();
});

for (const theme of ["light", "dark"] as const) {
  test(`a brand's logo is accessible in ${theme} mode`, async ({ page }) => {
    await inDemo(async (c) => {
      await c.query("update brands set logo_background = '#16302a' where id = $1", [DEMO_BRAND_ID]);
    });
    await page.goto(SETTINGS);
    await upload(page, "logo.png", png(160, 48, [232, 238, 234]), "image/png");
    await expect(toast(page)).toContainText("Logo saved.");
    await useTheme(page, theme);
    for (const [width, viewport] of Object.entries(WIDTHS)) {
      await page.setViewportSize(viewport);
      await page.goto(SETTINGS);
      await expect(page.getByRole("img", { name: "The brand's logo" })).toBeVisible();
      await expectAccessible(page);
      await shoot(page, `brand-logo-settings-${theme}-${width}`);
      await page.goto("/w/demo");
      await expectAccessible(page);
      await shoot(page, `brand-logo-brands-${theme}-${width}`, false);
    }
  });
}

/** Saves a screenshot under SCREENSHOT_DIR, when it's set, named with its own width. */
async function shoot(page: Page, name: string, fullPage = true): Promise<void> {
  const dir = process.env.SCREENSHOT_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage });
}
