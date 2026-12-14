import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { expect, test, type Page } from "@playwright/test";
import { DEMO_BRAND_ID, DEMO_WORKSPACE_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";

// The MCP server at /mcp (ADR 0021), driven by the official MCP client against the running app,
// with a key made on the API keys page as a person would. It answers what /v1/query answers, and a
// key for one brand sees that brand only. There's no page here, so nothing for axe to check.
const PAGE = "/w/demo/settings/api-keys";
const prefix = (project: string) => `E2E mcp key (${project})`;

async function deleteKeys(project: string) {
  await inDemo((c) =>
    c
      .query("delete from api_keys where workspace_id = $1 and starts_with(name, $2)", [
        DEMO_WORKSPACE_ID,
        prefix(project),
      ])
      .then(() => undefined),
  );
}

test.beforeAll(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await deleteKeys(info.project.name);
  // A workspace made after migration 0082 has MCP off; these specs use the demo's with any key.
  // Never turned off here: e2e/mcp-settings.create.spec.ts does that in a workspace of its own.
  await inDemo((c) =>
    c
      .query("update workspaces set mcp_enabled = true where id = $1", [DEMO_WORKSPACE_ID])
      .then(() => undefined),
  );
});

// Playwright reads fixtures from a destructured first argument, so it must be there, even empty.
// eslint-disable-next-line no-empty-pattern
test.afterAll(async ({}, info) => {
  await deleteKeys(info.project.name);
});

/** Makes a key on the API keys page and returns its token. */
async function makeKey(page: Page, name: string, scope?: string): Promise<string> {
  await page.goto(PAGE);
  const dialog = page.getByRole("dialog", { name: "Make an API key" });
  await expect(async () => {
    await page.getByRole("button", { name: "Make a key" }).click();
    await expect(dialog).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  const form = dialog.getByRole("form", { name: "Make an API key" });
  await form.getByLabel("Name").fill(name);
  if (scope) await form.getByLabel("Can read").selectOption(scope);
  await form.getByRole("button", { name: "Make key" }).click();
  const shown = page
    .getByRole("dialog", { name: "Copy your key now" })
    .getByTestId("new-key-token");
  await expect(shown).toHaveText(/^bck_/);
  return (await shown.textContent()) ?? "";
}

async function connect(baseURL: string, key: string): Promise<Client> {
  const client = new Client({ name: "e2e", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("/mcp", baseURL), {
      requestInit: { headers: { authorization: `Bearer ${key}` } },
    }),
  );
  return client;
}

test("an MCP client reads the demo brand through /mcp, as the API does", async ({
  page,
  request,
  baseURL,
}, info) => {
  if (!baseURL) throw new Error("the e2e projects set baseURL");
  const key = await makeKey(page, `${prefix(info.project.name)} all`);
  const client = await connect(baseURL, key);
  try {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(
      expect.arrayContaining(["list_brands", "query_metrics", "target_pacing", "sync_status"]),
    );
    const brands = await client.callTool({ name: "list_brands", arguments: {} });
    const listed = (brands.structuredContent as { brands: { id: string }[] }).brands;
    expect(listed.map((b) => b.id)).toContain(DEMO_BRAND_ID);

    const query = {
      brand_id: DEMO_BRAND_ID,
      metrics: ["spend", "revenue", "roas"],
      from: "2026-11-01",
      to: "2026-11-30",
      granularity: "week",
      compare: "previous_year",
    };
    const viaMcp = await client.callTool({ name: "query_metrics", arguments: query });
    expect(viaMcp.isError ?? false).toBe(false);
    const viaApi = await request.post("/v1/query", {
      headers: { authorization: `Bearer ${key}` },
      data: query,
    });
    expect(viaApi.status()).toBe(200);
    // With metrics by source on (the Playwright config turns it on), bare keys carry a
    // `source_required` warning listing the brand's sources at that moment, and other specs add and
    // take out connections of the demo brand while this one runs. So both answers must have it, and
    // the rest must match exactly.
    type Answer = { meta: { warnings: { code: string }[] } };
    const withoutSources = (a: Answer) => ({
      ...a,
      meta: { ...a.meta, warnings: a.meta.warnings.filter((w) => w.code !== "source_required") },
    });
    const mcpAnswer = viaMcp.structuredContent as Answer;
    const apiAnswer = (await viaApi.json()) as Answer;
    for (const a of [mcpAnswer, apiAnswer]) {
      expect(a.meta.warnings).toContainEqual(
        expect.objectContaining({ code: "source_required", metric: "spend" }),
      );
    }
    expect(withoutSources(mcpAnswer)).toEqual(withoutSources(apiAnswer));
    // The text form is marked as data.
    const [text] = viaMcp.content as { type: string; text: string }[];
    expect(text?.text).toMatch(/^<backcast-data tool="query_metrics">\{.*\}<\/backcast-data>$/s);

    const pacing = await client.callTool({
      name: "target_pacing",
      arguments: { brand_id: DEMO_BRAND_ID },
    });
    expect(pacing.isError ?? false).toBe(false);
  } finally {
    await client.close();
  }
});

test("a key for one brand reads only that brand", async ({ page, baseURL }, info) => {
  if (!baseURL) throw new Error("the e2e projects set baseURL");
  const key = await makeKey(page, `${prefix(info.project.name)} one`, DEMO_BRAND_ID);
  const client = await connect(baseURL, key);
  try {
    const brands = await client.callTool({ name: "list_brands", arguments: {} });
    expect((brands.structuredContent as { brands: { id: string }[] }).brands).toEqual([
      expect.objectContaining({ id: DEMO_BRAND_ID }),
    ]);
    const other = await client.callTool({
      name: "sync_status",
      arguments: { brand_id: "00000000-0000-4000-8000-000000000000" },
    });
    expect(other.isError).toBe(true);
    expect(other.structuredContent).toMatchObject({ error: { code: "forbidden" } });
  } finally {
    await client.close();
  }
});

test("without a key, /mcp answers 401 and never redirects to sign-in", async ({ playwright }) => {
  const api = await playwright.request.newContext();
  const res = await api.post(`${test.info().project.use.baseURL}/mcp`, {
    data: { jsonrpc: "2.0", id: 1, method: "tools/list" },
    maxRedirects: 0,
  });
  expect(res.status()).toBe(401);
  expect(res.headers()["www-authenticate"]).toContain("Bearer");
  await api.dispose();
});
