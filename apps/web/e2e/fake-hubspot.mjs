// A stand-in for HubSpot's API, loaded into the e2e app with `node --import` (see
// playwright.config.ts), so the browser checks can paste a service key or private app token and connect its
// portal without reaching HubSpot. It answers only requests carrying one of its own tokens and
// passes every other request to the real fetch untouched. Test-only: nothing in the app loads it.

// Joined at run time: written out whole, a made-up token still looks like a real one to
// secret scanning.
const fakeToken = (end) => ["pat", "na1", `e2e00000-0000-0000-0000-${end}`].join("-");

/** One invented portal per token, so the phone and desktop runs never connect the same one. */
const PORTALS = {
  [fakeToken("000000000001")]: 4900001,
  [fakeToken("000000000002")]: 4900002,
};
/** A token HubSpot no longer accepts: its app was deleted. */
const REVOKED = fakeToken("00000000dead");
const API = /^https:\/\/api\.hubapi\.com(\/[^?]*)/;

const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function answer(portalId, path) {
  if (path === "/account-info/2026-09/details") {
    // The portal's own zone differs from the demo brand's: the connection must take the brand's.
    return json(200, {
      portalId,
      timeZone: "US/Pacific",
      companyCurrency: "USD",
      uiDomain: "app.hubspot.com",
    });
  }
  if (path === "/crm/v3/pipelines/deals") {
    return json(200, {
      results: [
        {
          id: "default",
          label: "Sales Pipeline",
          stages: [{ id: "closedwon", label: "Closed won", metadata: { isClosed: "true" } }],
        },
      ],
    });
  }
  if (/^\/crm\/v3\/objects\/(contacts|deals)\/search$/.test(path)) {
    // The connection check's probe: an empty CRM is still one the token can read.
    return json(200, { total: 0, results: [] });
  }
  return json(404, { status: "error", message: "Not found", category: "OBJECT_NOT_FOUND" });
}

const realFetch = globalThis.fetch;

globalThis.fetch = async function fetch(input, init) {
  // Read without making a Request of it, which would use up a body the real fetch still needs.
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : {}));
  const match = API.exec(url);
  const token = headers.get("authorization")?.replace(/^Bearer /, "");
  if (match && token === REVOKED) {
    return json(401, {
      status: "error",
      message: "Authentication credentials not found.",
      category: "INVALID_AUTHENTICATION",
    });
  }
  if (match && token && token in PORTALS) return answer(PORTALS[token], match[1] ?? "");
  return realFetch(input, init);
};
