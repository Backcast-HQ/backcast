import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import {
  expect,
  test,
  type APIRequestContext,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";
import { CREATED_PREFIX } from "./cleanup.ts";
import { expectAccessible, screenshot, useTheme, type Theme, toast } from "./support.ts";

// Settings > MCP: turning MCP on makes the MCP key, shown once with each client's setup; a new key
// replaces it; turning MCP off revokes it and turns every key away at /mcp, even one that still
// works with the query API. Runs with the create specs, in a workspace of its own (off when it's
// made), so the demo's MCP is never switched off under the other specs.

async function createWorkspace(page: Page, info: TestInfo, theme: Theme): Promise<string> {
  const slug = `${CREATED_PREFIX}mcp-${info.project.name}-${theme}-${Date.now().toString(36)}`;
  await page.goto("/workspaces/new");
  await page.getByLabel("Workspace name").fill("Northwind Outdoor");
  await page.getByLabel("Address").fill(slug);
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page).toHaveURL(new RegExp(`/w/${slug}$`));
  return slug;
}

/** Whether an MCP client lists the tools at /mcp with a key, connecting as a client would. */
async function mcpWorks(baseURL: string, key: string): Promise<boolean> {
  const client = new Client({ name: "e2e", version: "1.0.0" });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL("/mcp", baseURL), {
        requestInit: { headers: { authorization: `Bearer ${key}` } },
      }),
    );
    return (await client.listTools()).tools.length > 0;
  } finally {
    await client.close().catch(() => {});
  }
}

/** tools/list at /mcp with a key that's turned away: its HTTP status, answered before any MCP. */
async function mcpStatus(request: APIRequestContext, key: string): Promise<number> {
  const res = await request.post("/mcp", {
    headers: {
      authorization: `Bearer ${key}`,
      accept: "application/json, text/event-stream",
    },
    data: { jsonrpc: "2.0", id: 1, method: "tools/list" },
    maxRedirects: 0,
  });
  return res.status();
}

/** Makes an ordinary API key on the API keys page and returns its token. */
async function makeApiKey(page: Page, slug: string): Promise<string> {
  await page.goto(`/w/${slug}/settings/api-keys`);
  const dialog = page.getByRole("dialog", { name: "Make an API key" });
  await expect(async () => {
    await page.getByRole("button", { name: "Make a key" }).click();
    await expect(dialog).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await dialog.getByLabel("Name").fill("Looker");
  await dialog.getByRole("button", { name: "Make key" }).click();
  const shown = page
    .getByRole("dialog", { name: "Copy your key now" })
    .getByTestId("new-key-token");
  await expect(shown).toHaveText(/^bck_/);
  const token = (await shown.textContent()) ?? "";
  await page.getByRole("button", { name: "Done" }).click();
  return token;
}

/** Opens a key dialog from `button`, sends it with `send`, and returns the key it shows once. */
async function keyFrom(
  page: Page,
  button: string,
  title: string,
  send: string,
  fill?: (dialog: Locator) => Promise<void>,
): Promise<string> {
  const dialog = page.getByRole("dialog", { name: title });
  await expect(async () => {
    await page.getByRole("button", { name: button }).click();
    await expect(dialog).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await fill?.(dialog);
  await dialog.getByRole("button", { name: send }).click();
  const shown = page.getByRole("dialog", { name: "Copy your MCP key now" });
  const key = shown.getByTestId("new-mcp-key");
  await expect(key).toHaveText(/^bck_/);
  return (await key.textContent()) ?? "";
}

for (const theme of ["light", "dark"] satisfies Theme[]) {
  test(`an admin turns MCP on, makes a new key and turns it off, in ${theme} mode`, async ({
    page,
    request,
    baseURL,
  }, info) => {
    if (!baseURL) throw new Error("the e2e projects set baseURL");
    await useTheme(page, theme);
    const slug = await createWorkspace(page, info, theme);
    const looker = await makeApiKey(page, slug);
    // Off for a new workspace: even a valid key is turned away at /mcp.
    expect(await mcpStatus(request, looker)).toBe(403);

    await page.goto(`/w/${slug}/settings/mcp`);
    const tabs = page.getByRole("navigation", { name: "Settings" });
    await expect(tabs.getByRole("link", { name: "MCP" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("heading", { level: 1, name: "MCP" })).toBeVisible();
    await expect(page.getByText("Off", { exact: true })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await expectAccessible(page);
    await screenshot(page, info, `mcp-off-${theme}`);

    // Turn on asks what the key reads, then shows it once with each client's setup.
    // With Can draft ticked, its MCP clients may draft custom metrics (ADR 0037).
    const first = await keyFrom(page, "Turn on", "Turn on MCP", "Turn on and make key", (d) =>
      d.getByRole("checkbox", { name: "Can draft" }).check(),
    );
    const shown = page.getByRole("dialog", { name: "Copy your MCP key now" });
    await expect(shown.getByText("This key won't be shown again.")).toBeVisible();
    for (const client of ["Claude Code", "Cursor", "Claude Desktop"]) {
      await expect(shown.getByRole("heading", { name: client })).toBeVisible();
      await expect(shown.getByRole("region", { name: client })).toContainText(first);
    }
    await expect(shown.getByRole("region", { name: "Claude Code" })).toContainText("/mcp");
    await expect(shown.getByRole("link", { name: "How to connect MCP clients" })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `mcp-key-dialog-${theme}`, { fullPage: false });
    await shown.getByRole("button", { name: "Done" }).click();
    await expect(shown).toBeHidden();
    // Gone for good: the page never shows the token.
    await expect(page.getByText(first)).toHaveCount(0);

    await expect(page.getByText("On", { exact: true })).toBeVisible();
    expect(await mcpWorks(baseURL, first)).toBe(true);
    expect(await mcpWorks(baseURL, looker)).toBe(true);
    await page.reload();
    await expect(page.getByText("Last used")).toBeVisible();
    await expect(page.getByText("Can draft custom metrics")).toBeVisible();
    await expect(page.getByText("Never")).toHaveCount(0);
    await expectAccessible(page);
    await screenshot(page, info, `mcp-on-${theme}`);

    // The API keys list marks it as the MCP key, managed from the MCP tab.
    await page.goto(`/w/${slug}/settings/api-keys`);
    await expect(page.getByRole("link", { name: "MCP tab" })).toBeVisible();
    await page.goto(`/w/${slug}/settings/mcp`);

    // A new key revokes the old one at once.
    const second = await keyFrom(page, "Make a new key", "Make a new MCP key?", "Make new key");
    expect(second).not.toBe(first);
    await page.getByRole("button", { name: "Done" }).click();
    expect(await mcpStatus(request, first)).toBe(401);
    expect(await mcpWorks(baseURL, second)).toBe(true);

    // Off: the MCP key is revoked, and every other key is turned away too.
    await page.getByText("Turn off…").click();
    await page.getByRole("button", { name: "Turn off MCP" }).click();
    await expect(toast(page)).toHaveText("MCP turned off.");
    await expect(page.getByText("Off", { exact: true })).toBeVisible();
    expect(await mcpStatus(request, second)).toBe(401);
    expect(await mcpStatus(request, looker)).toBe(403);
  });
}
