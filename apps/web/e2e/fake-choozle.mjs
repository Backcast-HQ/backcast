// A stand-in for Choozle's Outbound Reporting API, loaded into the e2e app with `node --import`
// (see playwright.config.ts), so the browser checks can add a Choozle login and pick its accounts
// without reaching Choozle. It signs in only its own API profiles, checking each signature as
// Choozle does, answers only the tokens it hands out, and passes every other request to the real
// fetch untouched. Test-only: nothing in the app loads it.
import { createHmac } from "node:crypto";

const KEY = "e2e-only-choozle-key";
/** API profile emails, each with the token a good signature earns. */
const PROFILES = {
  "e2e-api@example.com": "e2e-fake-choozle-token",
  // A profile added to no account.
  "e2e-api-empty@example.com": "e2e-fake-choozle-empty",
  // e2e/integrations-logins.spec.ts's, one per project, each reaching accounts of its own.
  "e2e-integrations-phone@example.com": "e2e-fake-choozle-integrations-phone",
  "e2e-integrations-desktop@example.com": "e2e-fake-choozle-integrations-desktop",
};
const TOKENS = new Set(Object.values(PROFILES));
const API = "https://app.choozle.com/api";

/** Invented accounts. */
const ACCOUNTS = [
  ["590001", "E2E Roasters Choozle", "A"],
  ["590002", "E2E Tea House Choozle", "A"],
  ["590003", "E2E Bakery Choozle", "A"],
].map(([id, name, state]) => ({ id, name, account_state: state, campaigns: [] }));

/** The accounts each integrations profile reaches: invented, and no other spec's. */
const INTEGRATIONS = Object.fromEntries(
  ["phone", "desktop"].map((p, i) => [
    `e2e-fake-choozle-integrations-${p}`,
    [
      [`5901${i}1`, `E2E Integrations ${p} Roasters`, "A"],
      [`5901${i}2`, `E2E Integrations ${p} Bakery`, "A"],
    ].map(([id, name, state]) => ({ id, name, account_state: state, campaigns: [] })),
  ]),
);

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

function signIn(body) {
  const form = new URLSearchParams(body);
  const email = form.get("email") ?? "";
  const timestamp = form.get("timestamp") ?? "";
  const expected = createHmac("sha256", KEY)
    .update(email + timestamp)
    .digest("hex");
  // Choozle answers a wrong email, a wrong key and a stale timestamp alike.
  const fresh = Math.abs(Date.now() - Date.parse(timestamp)) < 5 * 60_000;
  if (!Object.hasOwn(PROFILES, email) || form.get("signature") !== expected || !fresh) {
    return json({ error: "Request incomplete" }, 401);
  }
  return json({ token: PROFILES[email] });
}

const realFetch = globalThis.fetch;

globalThis.fetch = async function fetch(input, init) {
  // Read without using up a body the real fetch still needs.
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!url.startsWith(`${API}/`)) return realFetch(input, init);
  const path = url.slice(API.length).split("?")[0];
  if (path === "/auth") {
    const body = input instanceof Request ? await input.clone().text() : String(init?.body ?? "");
    const email = new URLSearchParams(body).get("email") ?? "";
    return Object.hasOwn(PROFILES, email) ? signIn(body) : realFetch(input, init);
  }
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : {}));
  const token = headers.get("token") ?? "";
  if (!TOKENS.has(token)) return realFetch(input, init);
  if (path === "/accounts") {
    return json({
      accounts: token === "e2e-fake-choozle-empty" ? [] : (INTEGRATIONS[token] ?? ACCOUNTS),
    });
  }
  return json({ error: "unknown path" }, 404);
};
