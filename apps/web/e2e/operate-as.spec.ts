import { createHash, randomBytes } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { DEMO_BRAND_ID, DEMO_WORKSPACE_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import { E2E_USER, STORAGE_STATE, expectAccessible, screenshot, useTheme } from "./support.ts";

// Operate as (ADR 0030), as a test plugin would start it: a read-only session as the e2e user in
// the demo workspace, opened from its one-use link in a browser that isn't signed in. The session
// row is made here the way the core's service makes it (only the link's hash is stored).

const ENGAGEMENTS = `/w/demo/b/${DEMO_BRAND_ID}/engagements`;

async function memberId(request: APIRequestContext): Promise<string> {
  const session = (await (await request.get("/api/auth/get-session")).json()) as {
    user?: { id?: string };
  } | null;
  const id = session?.user?.id;
  if (!id) throw new Error("the e2e user isn't signed in");
  return id;
}

/** A new session's link token, for `userId` in the demo workspace. */
async function startSession(userId: string, project: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await inDemo((c) =>
    c
      .query(
        `insert into operate_as_sessions (workspace_id, user_id, started_by, staff_name,
           staff_email, reason, link_token_hash, link_expires_at, expires_at)
         values ($1, $2, 'e2e-test-plugin', 'Sam Support', 'sam@support.example', $3, $4,
           now() + interval '2 minutes', now() + interval '30 minutes')`,
        [
          DEMO_WORKSPACE_ID,
          userId,
          `e2e (${project})`,
          createHash("sha256").update(token).digest("hex"),
        ],
      )
      .then(() => undefined),
  );
  return token;
}

let userId: string;

// The file's signed-out storage state below reaches beforeAll's request fixture too, so the
// member's own session comes from a context of its own (as in shopify-webhooks.spec.ts).
test.beforeAll(async ({ browser }, info) => {
  const context = await browser.newContext({
    ...(info.project.use.baseURL ? { baseURL: info.project.use.baseURL } : {}),
    storageState: STORAGE_STATE,
  });
  try {
    await makeDemoAdmin(context.request);
    userId = await memberId(context.request);
  } finally {
    await context.close();
  }
});

// Staff open the link in a browser of their own, signed in as nobody.
test.use({ storageState: { cookies: [], origins: [] } });

test("a read-only session shows its banner, refuses a change, and ends", async ({ page }, info) => {
  const token = await startSession(userId, info.project.name);
  await page.goto(`/operate-as/${token}`);
  await page.getByRole("button", { name: "Start session" }).click();

  const banner = page.getByRole("region", { name: "Viewing as a member" });
  await expect(banner).toContainText(`You’re viewing as ${E2E_USER.name} (Sam Support).`, {
    timeout: 20_000,
  });
  await expect(banner).toContainText("Read only.");
  await expect(banner.getByRole("button", { name: /close|dismiss/i })).toHaveCount(0);

  // A change is refused in the server action itself.
  await page.goto(ENGAGEMENTS);
  await expect(banner).toBeVisible();
  await page.getByLabel("Name").fill("Made while viewing as");
  await page.getByLabel("Starts").fill("2026-03-01");
  await page.getByLabel("Ends").fill("2026-03-31");
  await page.getByRole("button", { name: "Add engagement" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(
    `You're viewing as ${E2E_USER.name} in read-only mode, so changes are off.`,
  );

  // The link is spent: opening it again doesn't start another, and leaves this one running.
  const again = await page.request.post(`/operate-as/${token}/start`, {
    headers: { origin: new URL(page.url()).origin },
    maxRedirects: 0,
  });
  expect(again.headers().location).toBe("/operate-as/invalid");
  await page.reload();
  await expect(banner).toBeVisible();

  await banner.getByRole("button", { name: "End session" }).click();
  await expect(page.getByRole("heading", { name: "Session ended" })).toBeVisible();
  await page.goto("/w/demo");
  await expect(page).toHaveURL(/\/sign-in/);
});

for (const theme of ["light", "dark"] as const) {
  test(`the banner and the link's page are accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    const token = await startSession(userId, info.project.name);
    await page.goto(`/operate-as/${token}`);
    await expectAccessible(page);
    await screenshot(page, info, `operate-as-link-${theme}`);
    await page.getByRole("button", { name: "Start session" }).click();
    await expect(page.getByRole("region", { name: "Viewing as a member" })).toBeVisible({
      timeout: 20_000,
    });
    await expectAccessible(page);
    await screenshot(page, info, `operate-as-banner-${theme}`);
    await page.getByRole("button", { name: "End session" }).click();
  });
}
