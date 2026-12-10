// A stand-in for LinkedIn's token endpoint and Marketing API, loaded into the e2e app with
// `node --import` (see playwright.config.ts), so the browser checks can add a LinkedIn login and
// pick its ad accounts without reaching LinkedIn. It answers only its own refresh tokens and the
// access tokens it hands out for them, and passes every other request to the real fetch untouched.
// Test-only: nothing in the app loads it.

/** Refresh tokens, each traded for the access token beside it. */
const REFRESH = {
  "e2e-fake-linkedin-refresh": "e2e-fake-linkedin-token",
  // A member with a role on no ad account.
  "e2e-fake-linkedin-refresh-empty": "e2e-fake-linkedin-empty",
};
const TOKENS = new Set(Object.values(REFRESH));
const TOKEN_URL = "https://www.linkedin.com/oauth/v2/accessToken";
const API = /^https:\/\/api\.linkedin\.com(\/rest\/.+|\/v2\/me)$/;

/** Invented ad accounts. */
const ACCOUNTS = [
  ["590000001", "E2E Roasters LinkedIn"],
  ["590000002", "E2E Tea House LinkedIn"],
  ["590000003", "E2E Bakery LinkedIn"],
].map(([id, name]) => ({ id: Number(id), name, currency: "USD", status: "ACTIVE" }));

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

function answer(token, path) {
  const empty = token === "e2e-fake-linkedin-empty";
  if (path === "/v2/me") return json({ id: empty ? "e2eMemberEmpty" : "e2eMember" });
  if (path === "/rest/adAccountUsers") {
    return json({
      elements: empty
        ? []
        : ACCOUNTS.map((a) => ({ account: `urn:li:sponsoredAccount:${a.id}`, role: "VIEWER" })),
    });
  }
  const account = /^\/rest\/adAccounts\/(\d+)$/.exec(path);
  if (account) {
    const found = ACCOUNTS.find((a) => String(a.id) === account[1]);
    // An account the member has no role on is a 403, as LinkedIn answers.
    if (empty || !found) return json({ status: 403, message: "Not enough permissions" }, 403);
    return json(found);
  }
  return json({ status: 404, message: "unknown path" }, 404);
}

const realFetch = globalThis.fetch;

globalThis.fetch = async function fetch(input, init) {
  // Read without using up a body the real fetch still needs.
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url === TOKEN_URL) {
    const body = input instanceof Request ? await input.clone().text() : String(init?.body ?? "");
    const refresh = new URLSearchParams(body).get("refresh_token") ?? "";
    if (Object.hasOwn(REFRESH, refresh)) {
      return json({ access_token: REFRESH[refresh], expires_in: 5_184_000 });
    }
    return realFetch(input, init);
  }
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : {}));
  const token = (headers.get("authorization") ?? "").replace(/^Bearer /, "");
  const match = API.exec(url.split("?")[0] ?? "");
  if (match && TOKENS.has(token)) return answer(token, match[1] ?? "");
  return realFetch(input, init);
};
