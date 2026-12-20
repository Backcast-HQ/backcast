// Connecting an HTTP request end to end, against a real database and the real connector answering
// from a made-up JSON API: a login's secrets are sealed and only their names come back, a test
// request shows the first page and the rows a mapping makes, a request that strays from the
// login's origin or names a secret it lacks is refused before anything is sent, the workspace's
// limit holds, and only someone who may manage connections gets anywhere.
import { randomBytes, randomUUID } from "node:crypto";
import {
  brands,
  connect,
  envMasterKeyring,
  Vault,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addLogin, ConnectError, type ConnectDeps } from "../lib/connect.ts";
import { providerSetup } from "../lib/connectors.ts";
import {
  connectHttp,
  fieldPreview,
  httpLoginSummary,
  presetEntries,
  readHttpLogin,
  testHttp,
} from "../lib/http-source.ts";
import { memoryRateLimiter } from "../lib/throttle.ts";

const A = randomUUID();
const brand = randomUUID();
const API = "https://api.example.com";
const TOKEN = "fixture-token-0001";
const setup = providerSetup("http");
if (!setup) throw new Error("no http setup");

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

const sent: Request[] = [];
async function http(req: Request): Promise<Response> {
  sent.push(req);
  const url = new URL(req.url);
  if (req.headers.get("authorization") !== `Bearer ${TOKEN}`) {
    return new Response(`{"error":"bad token ${req.headers.get("authorization") ?? ""}"}`, {
      status: 401,
    });
  }
  if (url.pathname === "/v1/echo") {
    return Response.json({ rows: [{ day: "2026-12-03", q: `key=${TOKEN}`, n: 1 }] });
  }
  const from = url.searchParams.get("start") ?? "";
  return Response.json({
    data: [
      { day: from, campaign: { name: "Spring Radio" }, spend: 10.5, clicks: 3 },
      { day: from, campaign: { name: "Print Insert" }, spend: 0.25, clicks: 1 },
    ],
  });
}

const request = {
  url: `${API}/v1/report`,
  headers: [{ name: "Authorization", value: "Bearer {{secret.token}}" }],
  query: [{ name: "start", value: "{{start}}" }],
  recordsPath: "data",
};
const mapping = {
  dateColumn: "day",
  dimensions: ["campaign.name"],
  measures: ["spend", "clicks"],
  labels: { "campaign.name": "Campaign", spend: "Spend ($)" },
};

describe("an HTTP request login form", () => {
  it("makes each preset's named secrets, never echoing a value in an error", () => {
    expect(
      readHttpLogin(form({ auth: "bearer", origin: "api.example.com/v1/x", token: TOKEN })),
    ).toEqual({
      origin: API,
      auth: "bearer",
      secrets: { token: TOKEN },
    });
    expect(
      readHttpLogin(form({ auth: "basic", origin: API, username: "fixture-user", password: "" }))
        .secrets,
    ).toEqual({ username: "fixture-user", password: "" });
    expect(
      readHttpLogin(
        form({
          auth: "oauth2",
          origin: API,
          client_id: "fixture-client",
          client_secret: "fixture-secret",
          token_url: "https://auth.example.com/oauth/token",
          client_auth: "body",
        }),
      ).oauth,
    ).toEqual({ tokenUrl: "https://auth.example.com/oauth/token", clientAuth: "body" });
    expect(
      readHttpLogin(
        form({
          auth: "custom",
          origin: API,
          "secret-name-0": "Account_Key",
          "secret-value-0": "fixture-account-key",
        }),
      ).secrets,
    ).toEqual({ account_key: "fixture-account-key" });
    expect(readHttpLogin(form({ auth: "none", origin: "" }))).toEqual({
      auth: "none",
      secrets: {},
    });
  });

  it("refuses a login with secrets and no origin, or secrets Backcast derives", () => {
    expect(() => readHttpLogin(form({ auth: "bearer", token: "fixture-x" }))).toThrow(/API origin/);
    expect(() =>
      readHttpLogin(form({ auth: "bearer", origin: "http://api.example.com", token: "x" })),
    ).toThrow(/https address/);
    const derived = form({
      auth: "custom",
      origin: API,
      "secret-name-0": "basic",
      "secret-value-0": "fixture-v",
    });
    expect(() => readHttpLogin(derived)).toThrow(ConnectError);
    try {
      readHttpLogin(
        form({
          auth: "custom",
          origin: API,
          "secret-name-0": "bad name",
          "secret-value-0": "hidden-value",
        }),
      );
    } catch (error) {
      expect((error as Error).message).not.toContain("hidden-value");
    }
  });

  it("starts the request with the preset's header, for the person to check", () => {
    expect(presetEntries({ origin: API, auth: "bearer", secretNames: ["token"] })).toEqual({
      url: `${API}/`,
      headers: [{ name: "Authorization", value: "Bearer {{secret.token}}" }],
      query: [],
    });
    expect(
      presetEntries({ origin: API, auth: "basic", secretNames: ["basic", "password", "username"] })
        .headers,
    ).toEqual([{ name: "Authorization", value: "{{secret.basic}}" }]);
    expect(presetEntries({ origin: null, auth: "none", secretNames: [] })).toEqual({
      url: "https://",
      headers: [],
      query: [],
    });
  });
});

describe("the mapping step's fields", () => {
  it("suggest the date field and what each other field holds", () => {
    const preview = fieldPreview(
      [
        { field: "day", filled: 2, dates: 2, numbers: 0, samples: [] },
        { field: "campaign.name", filled: 2, dates: 0, numbers: 0, samples: [] },
        { field: "spend", filled: 2, dates: 0, numbers: 2, samples: [] },
        { field: "s.pend", filled: 2, dates: 0, numbers: 2, samples: [] },
      ],
      2,
    );
    expect(preview.suggestedDate).toBe("day");
    expect(preview.columns.map((c) => c.suggested)).toEqual(["skip", "text", "number", "skip"]);
    // Two paths the table reader can't tell apart: the second can't be mapped as is.
    expect(preview.columns[3]?.problem).toMatch(/reads the same as spend/);
  });
});

describe.runIf(adminUrl)("connecting an HTTP request", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let raw: pg.Client;
  let deps: ConnectDeps;
  let loginId: string;
  let allowed = true;
  const limiter = () => memoryRateLimiter({ limit: 20, windowMs: 60_000 });

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_http_source");
    conn = connect(db.appUrl, { max: 4 });
    raw = new pg.Client({ connectionString: db.url });
    await raw.connect();
    await conn.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "w", slug: `w-${A.slice(0, 8)}` });
      await tx.insert(brands).values({
        workspaceId: A,
        id: brand,
        name: "brand",
        reportingTimeZone: "America/Denver",
        reportingCurrency: "USD",
      });
    });
    const vault = new Vault(
      envMasterKeyring({
        BACKCAST_MASTER_KEY: randomBytes(32).toString("base64"),
      } as unknown as NodeJS.ProcessEnv),
    );
    deps = {
      db: conn,
      vault,
      workspaceId: A,
      // As the app's: every write checks the role first, in its own transaction.
      write: (fn) => {
        if (!allowed) throw new Error("Only owners and admins can add connections");
        return conn.tenant.withWorkspace(A, fn);
      },
      http,
      log: () => {},
      now: () => new Date("2026-12-07T12:00:00Z"),
    };
    loginId = await addLogin(
      deps,
      setup,
      readHttpLogin(form({ auth: "bearer", origin: API, token: TOKEN })) as unknown as Record<
        string,
        string
      >,
    );
  });

  afterAll(async () => {
    await raw?.end();
    await conn?.close();
    await db?.drop();
  });

  it("seals the login, names it by its host, and gives the wizard only its secrets' names", async () => {
    const row = await raw.query("select label, provider from logins where id = $1", [loginId]);
    expect(row.rows[0]).toEqual({ label: "HTTP API at api.example.com", provider: "http" });
    const stored = await raw.query("select * from logins where id = $1", [loginId]);
    expect(JSON.stringify(stored.rows)).not.toContain(TOKEN);
    expect(await httpLoginSummary(deps, setup, loginId)).toEqual({
      origin: API,
      auth: "bearer",
      secretNames: ["token"],
    });
    expect(sent).toEqual([]);
  });

  it("tests a request: the first page's fields, and the rows and keys a mapping makes", async () => {
    sent.length = 0;
    const out = await testHttp(
      deps,
      setup,
      loginId,
      { request, mapping, timeZone: "America/Denver" },
      limiter(),
      "UTC",
    );
    expect(sent).toHaveLength(1);
    expect(out.result).toMatchObject({ status: 200, records: 2, nextPage: false, problem: null });
    expect(out.preview.suggestedDate).toBe("day");
    expect(out.preview.columns.map((c) => [c.header, c.suggested])).toEqual([
      ["day", "skip"],
      ["campaign.name", "text"],
      ["spend", "number"],
      ["clicks", "number"],
    ]);
    expect(out.result.mapped?.rows).toHaveLength(2);
    expect(out.keys).toEqual([
      { label: "Spend ($)", key: "custom.spend" },
      { label: "clicks", key: "custom.clicks" },
    ]);
  });

  it("shows a refused secret without marking the login, and redacts what the API echoes", async () => {
    const out = await testHttp(
      deps,
      setup,
      loginId,
      {
        request: {
          ...request,
          headers: [{ name: "Authorization", value: "Bearer x{{secret.token}}" }],
        },
      },
      limiter(),
      "UTC",
    );
    expect(out.result.status).toBe(401);
    expect(out.result.excerpt).toBe('{"error":"bad token Bearer x[redacted]"}');
    const login = await raw.query("select status from logins where id = $1", [loginId]);
    expect(login.rows[0]?.status).toBe("ok");
  });

  it("refuses a request off the login's origin, or naming a secret it lacks, before sending it", async () => {
    sent.length = 0;
    await expect(
      testHttp(
        deps,
        setup,
        loginId,
        { request: { ...request, url: "https://other.example.com/v1" } },
        limiter(),
        "UTC",
      ),
    ).rejects.toThrow("This login's secrets only go to https://api.example.com");
    await expect(
      testHttp(
        deps,
        setup,
        loginId,
        { request: { ...request, headers: [{ name: "X-Key", value: "{{secret.api_key}}" }] } },
        limiter(),
        "UTC",
      ),
    ).rejects.toThrow("This login has no secret called api_key. Its secrets are token.");
    await expect(
      testHttp(
        deps,
        setup,
        loginId,
        { request: { ...request, url: "https://169.254.169.254/latest" } },
        limiter(),
        "UTC",
      ),
    ).rejects.toThrow(/URL: the URL names an address that isn't public/);
    expect(sent).toEqual([]);
  });

  it("holds a workspace to its limit of test requests a minute", async () => {
    const one = memoryRateLimiter({ limit: 1, windowMs: 60_000 });
    await testHttp(deps, setup, loginId, { request }, one, "UTC");
    await expect(testHttp(deps, setup, loginId, { request }, one, "UTC")).rejects.toThrow(
      /test requests in a minute/,
    );
  });

  it("saves the request and mapping as a connection in the zone the team chose", async () => {
    const id = await connectHttp(
      deps,
      setup,
      brand,
      loginId,
      {
        request,
        mapping,
        timeZone: "Europe/Berlin",
        name: "",
      },
      limiter(),
    );
    const row = await raw.query(
      "select provider, name, account_time_zone, config, external_account_id from connections where id = $1",
      [id],
    );
    expect(row.rows[0]).toMatchObject({
      provider: "http",
      name: "api.example.com/v1/report",
      account_time_zone: "Europe/Berlin",
      config: {
        url: `${API}/v1/report`,
        dateColumn: "day",
        measures: ["spend", "clicks"],
        timeZone: "Europe/Berlin",
      },
    });
    expect(row.rows[0]?.external_account_id).toMatch(/^api\.example\.com\/v1\/report#/);
    expect(JSON.stringify(row.rows[0]?.config)).not.toContain(TOKEN);
    // The same request again is the same connection, with the new mapping.
    const again = await connectHttp(
      deps,
      setup,
      brand,
      loginId,
      {
        request,
        mapping: { ...mapping, measures: ["spend"] },
        timeZone: "Europe/Berlin",
        name: "",
      },
      limiter(),
    );
    expect(again).toBe(id);
  });

  it("refuses a mapping that names a field the response lacks, or two labels that clash", async () => {
    await expect(
      connectHttp(
        deps,
        setup,
        brand,
        loginId,
        {
          request,
          mapping: { ...mapping, measures: ["cost"] },
          timeZone: "UTC",
          name: "",
        },
        limiter(),
      ),
    ).rejects.toThrow("the response has no field cost");
    await expect(
      connectHttp(
        deps,
        setup,
        brand,
        loginId,
        {
          request,
          mapping: { ...mapping, labels: { spend: "Total", clicks: "total!" } },
          timeZone: "UTC",
          name: "",
        },
        limiter(),
      ),
    ).rejects.toThrow(/Labels: two fields have the same label/);
  });

  it("holds connecting to the same limit, so failed connects can't send unlimited requests", async () => {
    const one = memoryRateLimiter({ limit: 1, windowMs: 60_000 });
    const bad = { request, mapping: { ...mapping, measures: ["cost"] }, timeZone: "UTC", name: "" };
    await expect(connectHttp(deps, setup, brand, loginId, bad, one)).rejects.toThrow(
      "no field cost",
    );
    sent.length = 0;
    await expect(connectHttp(deps, setup, brand, loginId, bad, one)).rejects.toThrow(
      /test requests in a minute/,
    );
    expect(sent).toEqual([]);
  });

  it("does nothing for someone who can't manage connections", async () => {
    allowed = false;
    sent.length = 0;
    try {
      await expect(testHttp(deps, setup, loginId, { request }, limiter(), "UTC")).rejects.toThrow(
        /owners and admins/,
      );
      await expect(
        connectHttp(
          deps,
          setup,
          brand,
          loginId,
          { request, mapping, timeZone: "UTC", name: "" },
          limiter(),
        ),
      ).rejects.toThrow(/owners and admins/);
      expect(sent).toEqual([]);
    } finally {
      allowed = true;
    }
  });
});
