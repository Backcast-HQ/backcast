// A stand-in for TikTok's Business API, loaded into the e2e app with `node --import` (see
// playwright.config.ts), so the browser checks can add a TikTok login and pick its advertisers
// without reaching TikTok. It answers only requests carrying one of its own tokens and passes every
// other request to the real fetch untouched. Test-only: nothing in the app loads it.

/** Reaches the advertisers below. */
const FAKE_TOKEN = "e2e-fake-tiktok-token";
/** A user no advertiser was shared with. */
const EMPTY_TOKEN = "e2e-fake-tiktok-empty";
const API = /^https:\/\/business-api\.tiktok\.com\/open_api\/v[\d.]+(\/.+)$/;

/** Invented advertisers. Ids are 19 digits, as TikTok's are, and always strings. */
const ADVERTISERS = [
  ["7900000000000000001", "E2E Roasters TikTok"],
  ["7900000000000000002", "E2E Tea House TikTok"],
  ["7900000000000000003", "E2E Bakery TikTok"],
].map(([advertiser_id, name]) => ({
  advertiser_id,
  name,
  currency: "USD",
  timezone: "Etc/GMT+5",
  display_timezone: "America/New_York",
}));

/** TikTok's envelope: HTTP 200 whatever happened, with the outcome in `code`. */
const reply = (code, data, message = code === 0 ? "OK" : "error") =>
  new Response(JSON.stringify({ code, message, request_id: "e2e", data }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

function answer(token, path, query) {
  const empty = token === EMPTY_TOKEN;
  if (path === "/user/info/") {
    return reply(0, { core_user_id: empty ? "7990000000000000002" : "7990000000000000001" });
  }
  if (path === "/oauth2/advertiser/get/") {
    if (!query.get("app_id") || !query.get("secret")) return reply(40002, {}, "app_id is required");
    return reply(0, {
      list: empty
        ? []
        : ADVERTISERS.map((a) => ({ advertiser_id: a.advertiser_id, advertiser_name: a.name })),
    });
  }
  if (path === "/advertiser/info/") {
    let ids = [];
    try {
      ids = JSON.parse(query.get("advertiser_ids") ?? "[]");
    } catch {
      return reply(40002, {}, "advertiser_ids is invalid");
    }
    // An advertiser the user can't see is a permission error, as TikTok answers.
    const found = ADVERTISERS.filter((a) => ids.includes(a.advertiser_id));
    if (empty || found.length < ids.length) {
      return reply(40001, {}, "No permission to operate advertiser");
    }
    return reply(0, { list: found });
  }
  return reply(40002, {}, "unknown path");
}

const realFetch = globalThis.fetch;

globalThis.fetch = async function fetch(input, init) {
  // Read without making a Request of it, which would use up a body the real fetch still needs.
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : {}));
  const [base, search = ""] = url.split("?");
  const match = API.exec(base ?? "");
  const token = headers.get("access-token");
  if (match && (token === FAKE_TOKEN || token === EMPTY_TOKEN)) {
    return answer(token, match[1] ?? "", new URLSearchParams(search));
  }
  return realFetch(input, init);
};
