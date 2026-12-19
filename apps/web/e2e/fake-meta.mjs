// A stand-in for Meta's Graph API, loaded into the e2e app with `node --import` (see
// playwright.config.ts), so the browser checks can add a Meta login and pick its ad accounts, or
// its Facebook Pages and their linked Instagram accounts (ADR 0046), without reaching Meta. It answers only requests carrying one of its own tokens and passes every
// other request to the real fetch untouched. Test-only: nothing in the app loads it.

/** Reaches the accounts below. */
const FAKE_TOKEN = "e2e-fake-meta-token";
/** A user with no ad accounts assigned. */
const EMPTY_TOKEN = "e2e-fake-meta-empty";
const GRAPH = /^https:\/\/graph\.facebook\.com\/v[\d.]+\/(.+)$/;

/** Invented ad accounts, enough of them for the picker to offer a search box. */
const ACCOUNTS = [
  ["9000000001", "E2E Roasters – Prospecting"],
  ["9000000002", "E2E Roasters – Retargeting"],
  ["9000000003", "E2E Roasters – Wholesale"],
  ["9000000004", "E2E Tea House – Brand"],
  ["9000000005", "E2E Tea House – Catalog", "America/Los_Angeles"],
  ["9000000006", "E2E Bakery – Local"],
  ["9000000007", "E2E Bakery – Holiday", "America/Los_Angeles"],
].map(([id, name, zone]) => ({
  account_id: id,
  id: `act_${id}`,
  name,
  currency: "USD",
  // One account per project counts its days in another zone than the demo brand's.
  timezone_name: zone ?? "America/New_York",
}));

/** Listed, but every read of it is refused: connecting it fails. */
const REVOKED = {
  account_id: "9000000008",
  id: "act_9000000008",
  name: "E2E Roasters – Access removed",
  currency: "USD",
  timezone_name: "America/New_York",
};
ACCOUNTS.push(REVOKED);

/** Accounts the list leaves out but the token can read: to type by hand, one per project. */
const UNLISTED = ["9000000098", "9000000099"].map((id, i) => ({
  account_id: id,
  id: `act_${id}`,
  name: `E2E Roasters – Unlisted ${i + 1}`,
  currency: "USD",
  timezone_name: "America/New_York",
}));

/** Invented Facebook Pages, two with an Instagram professional account linked. */
const PAGES = [
  {
    id: "9100000001",
    name: "E2E Roasters",
    instagram_business_account: { id: "9200000001", username: "e2eroasters", name: "E2E Roasters" },
  },
  {
    id: "9100000002",
    name: "E2E Tea House",
    instagram_business_account: {
      id: "9200000002",
      username: "e2eteahouse",
      name: "E2E Tea House",
    },
  },
  { id: "9100000003", name: "E2E Bakery" },
];

const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const NO_SUCH_ACCOUNT = {
  error: {
    message: "Unsupported get request.",
    type: "GraphMethodException",
    code: 100,
    error_subcode: 33,
  },
};

function answer(token, path) {
  const empty = token === EMPTY_TOKEN;
  if (path === "me") return json(200, { id: empty ? "e2e-fake-meta-empty" : "e2e-fake-meta-user" });
  if (path === "me/adaccounts") {
    return json(200, { data: empty ? [] : ACCOUNTS, paging: { cursors: {} } });
  }
  if (path === "me/accounts")
    return json(200, { data: empty ? [] : PAGES, paging: { cursors: {} } });
  const account = [...ACCOUNTS, ...UNLISTED].find((a) => a.id === path);
  if (empty || !account || account === REVOKED) return json(400, NO_SUCH_ACCOUNT);
  return json(200, account);
}

const realFetch = globalThis.fetch;

globalThis.fetch = async function fetch(input, init) {
  // Read without making a Request of it, which would use up a body the real fetch still needs.
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : {}));
  const match = GRAPH.exec(url.split("?")[0] ?? "");
  const token = headers.get("authorization")?.replace(/^Bearer /, "");
  if (match && (token === FAKE_TOKEN || token === EMPTY_TOKEN)) {
    return answer(token, decodeURIComponent(match[1] ?? ""));
  }
  return realFetch(input, init);
};
