// A stand-in for Google's token, userinfo and Sheets endpoints, and for a server of CSV files, so
// the browser checks can walk the sheet and file wizards to the end without reaching the network.
// Only with BACKCAST_E2E_FAKE_GOOGLE=on and outside production, as lib/clock.ts pins time; every
// other request goes to the network. Spreadsheet ids starting "1E2eSheet" are answered; any other
// id is a 404. On the file host, any path ending ".csv" is the same file.
import { guardedHttp } from "@backcast/connectors-sdk/egress";

type Http = (request: Request) => Promise<Response>;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** The fake sheet: a header row and a month of hand-kept rows, with the mistakes people make. */
export function e2eSheetValues(): unknown[][] {
  const rows: unknown[][] = [["Date", "Channel", "Spend", "Leads", "Notes"]];
  for (let day = 1; day <= 12; day++) {
    // Sheets sends dates as serial numbers: 46357 is 2026-12-01.
    rows.push([46356 + day, day % 2 ? "Radio" : "Print", 100 + day * 12.5, day % 4 ? day : "n/a"]);
  }
  rows.push(["Total", "", 1000, 70, "checked"]);
  return rows;
}

/** Where the fake CSV files are. */
export const E2E_FILE_HOST = "https://files.e2e.example";

/** The fake CSV file: a month of exported rows, separated by semicolons, the European way. */
export function e2eCsvText(): string {
  const lines = ["Datum;Kanal;Kosten;Leads"];
  for (let day = 1; day <= 12; day++) {
    const cost = (100 + day * 12.5).toFixed(2).replace(".", ",");
    lines.push(
      `${String(day).padStart(2, "0")}.12.2026;${day % 2 ? "Radio" : "Print"};${cost};${day}`,
    );
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Klaviyo's accounts and metrics, for keys starting "pk_e2e_": the account's id is the rest of the
 * key, so each spec's key is its own account. It has no "Placed Order" metric, so its conversion
 * metric must be chosen. Any other key goes to the network.
 */
function fakeKlaviyo(request: Request, url: URL): Response | null {
  const key = request.headers.get("authorization")?.replace(/^Klaviyo-API-Key /, "") ?? "";
  if (url.origin !== "https://a.klaviyo.com" || !key.startsWith("pk_e2e_")) return null;
  const page = (data: unknown[]) => json({ data, links: { next: null } });
  if (url.pathname === "/api/accounts/") {
    return page([
      {
        id: key.slice("pk_e2e_".length),
        attributes: {
          contact_information: { organization_name: "E2E Klaviyo account" },
          timezone: "America/New_York",
          preferred_currency: "USD",
        },
      },
    ]);
  }
  if (url.pathname === "/api/metrics/") {
    const metric = (id: string, name: string, source: string) => ({
      id,
      attributes: { name, integration: { name: source } },
    });
    return page([
      metric("E2eOpn", "Opened Email", "Klaviyo"),
      metric("E2eOrd", "Ordered Product", "API"),
    ]);
  }
  return json({ errors: [{ code: "not_found" }] }, 404);
}

const GRANT = "e2e-grant.";

/**
 * The code a spec sends back from its stand-in for Google's consent screen: the fake token
 * endpoint trades it for this refresh token, saying these scopes were granted.
 */
export function e2eGrantCode(refreshToken: string, scope: string): string {
  return GRANT + Buffer.from(JSON.stringify({ refreshToken, scope })).toString("base64url");
}

function readGrantCode(code: string): { refreshToken: string; scope: string } | null {
  if (!code.startsWith(GRANT)) return null;
  try {
    const grant: unknown = JSON.parse(
      Buffer.from(code.slice(GRANT.length), "base64url").toString("utf8"),
    );
    if (
      grant &&
      typeof grant === "object" &&
      "refreshToken" in grant &&
      "scope" in grant &&
      typeof grant.refreshToken === "string" &&
      typeof grant.scope === "string" &&
      grant.refreshToken
    ) {
      return { refreshToken: grant.refreshToken, scope: grant.scope };
    }
  } catch {
    // not one of ours
  }
  return null;
}

async function fakeGoogle(request: Request): Promise<Response | null> {
  const url = new URL(request.url);
  const klaviyo = fakeKlaviyo(request, url);
  if (klaviyo) return klaviyo;
  if (url.origin === E2E_FILE_HOST) {
    return url.pathname.endsWith(".csv")
      ? new Response(e2eCsvText(), { headers: { "Content-Type": "text/csv" } })
      : new Response("Not found", { status: 404 });
  }
  if (url.origin === "https://oauth2.googleapis.com" && url.pathname === "/token") {
    const form = new URLSearchParams(await request.clone().text());
    const code = form.get("code") ?? "";
    if (form.get("grant_type") === "authorization_code") {
      // A sign-in's code, as a spec makes it: the refresh token to grant and the scopes the
      // person left ticked (e2eGrantCode). Any other code is refused, as Google refuses a bad one.
      const grant = readGrantCode(code);
      if (!grant) return json({ error: "invalid_grant" }, 400);
      return json({
        access_token: `e2e-${grant.refreshToken}`,
        refresh_token: grant.refreshToken,
        scope: grant.scope,
        expires_in: 3599,
      });
    }
    // The access token carries the refresh token, so each spec's login is its own Google user.
    const refresh = form.get("refresh_token") ?? "";
    return json({ access_token: `e2e-${refresh}`, expires_in: 3599 });
  }
  if (url.origin === "https://openidconnect.googleapis.com") {
    const token = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
    return json({ sub: token.slice(0, 100) || "e2e" });
  }
  if (url.origin !== "https://sheets.googleapis.com") return null;
  const m = /^\/v4\/spreadsheets\/([^/]+)(\/values\/.+)?$/.exec(url.pathname);
  const id = m?.[1] ?? "";
  if (!id.startsWith("1E2eSheet")) {
    return json({ error: { code: 404, message: "Requested entity was not found." } }, 404);
  }
  if (!m?.[2]) {
    return json({
      spreadsheetId: id,
      properties: { title: "E2E media plan", locale: "en_US" },
      sheets: [{ properties: { title: "Spend" } }, { properties: { title: "Notes" } }],
    });
  }
  const range = decodeURIComponent(m[2].slice("/values/".length));
  return json({ values: range.startsWith("'Spend'") ? e2eSheetValues() : [] });
}

/** What connectors reach the network through (ADR 0040): never the global fetch, which Next wraps. */
const network = guardedHttp();

/**
 * The connect flow's HTTP, which connectors get as `ctx.http`: the guarded network, which only
 * reaches public addresses. In e2e runs, the fake here first, then the global fetch, which the
 * other platforms' stand-ins (e2e/fake-*.mjs, loaded into `next dev`) patch. `send` and `standIns`
 * are for tests.
 */
export function connectHttp(
  env: Record<string, string | undefined> = process.env,
  send: Http = network,
  standIns: Http = (request) => fetch(request),
): Http {
  if (env.BACKCAST_E2E_FAKE_GOOGLE !== "on" || env.NODE_ENV === "production") return send;
  // Never in production (above).
  return async (request) => (await fakeGoogle(request)) ?? standIns(request);
}
