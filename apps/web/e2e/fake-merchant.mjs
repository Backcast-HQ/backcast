// A stand-in for Google's token and userinfo endpoints and the Merchant API, loaded into the e2e
// app with `node --import` (see playwright.config.ts), so the browser checks can add a Merchant
// Center login and pick its accounts without reaching Google. It answers only its own fake
// refresh token, and the access token it trades that for, and passes every other request to the
// real fetch untouched. Test-only: nothing in the app loads it.

/**
 * The refresh token to paste, and the access token it's traded for: the same one lib/e2e-google.ts
 * gives under `next dev`, so either fake can answer the token call.
 */
const FAKE_REFRESH = "e2e-fake-merchant-refresh";
const FAKE_ACCESS = `e2e-${FAKE_REFRESH}`;
const ACCOUNTS = "https://merchantapi.googleapis.com/accounts/v1/accounts";
const REPORTS =
  /^https:\/\/merchantapi\.googleapis\.com\/reports\/v1\/accounts\/(\d+)\/reports:search$/;

const account = (id, name, zone = "America/New_York") => ({
  name: `accounts/${id}`,
  accountId: id,
  accountName: name,
  timeZone: { id: zone },
  languageCode: "en-US",
});

/** A standalone store, and an advanced account whose sub-accounts are listed in its place. */
const STANDALONE = [
  account("8100000001", "E2E Mugs Store"),
  account("8100000002", "E2E Teapots Store", "Europe/London"),
];
const ADVANCED = account("8100000010", "E2E Agency Advanced");
const SUBACCOUNTS = [
  account("8100000011", "E2E Kettles – US"),
  account("8100000012", "E2E Kettles – UK", "Europe/London"),
];
/** Listed, but its project registration is missing: connecting it says so. */
const UNREGISTERED = account("8100000020", "E2E Unregistered Shop");

const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const NOT_REGISTERED = {
  error: {
    code: 401,
    status: "UNAUTHENTICATED",
    message:
      "GCP project with id e2e-project and number 100000000000 is not registered with the merchant account. Follow these steps https://developers.google.com/merchant/api/guides/quickstart#register_as_a_developer to register the GCP project with the merchant account then try calling the API again in 5 minutes.",
  },
};

function answer(url) {
  const path = url.origin + url.pathname;
  if (path === ACCOUNTS) return json(200, { accounts: [...STANDALONE, ADVANCED, UNREGISTERED] });
  const sub = /^(\d+):listSubaccounts$/.exec(path.slice(ACCOUNTS.length + 1));
  if (sub) {
    // Google refuses the unregistered shop's calls, sub-account listing included.
    if (sub[1] === UNREGISTERED.accountId) return json(401, NOT_REGISTERED);
    return json(200, sub[1] === ADVANCED.accountId ? { accounts: SUBACCOUNTS } : {});
  }
  const one = [...STANDALONE, ...SUBACCOUNTS].find((a) => path === `${ACCOUNTS}/${a.accountId}`);
  if (one) return json(200, one);
  if (path === `${ACCOUNTS}/${UNREGISTERED.accountId}`) return json(401, NOT_REGISTERED);
  const report = REPORTS.exec(path);
  if (report) return json(200, {});
  return json(404, { error: { code: 404, status: "NOT_FOUND", message: "Not found." } });
}

const realFetch = globalThis.fetch;

globalThis.fetch = async function fetch(input, init) {
  const url = new URL(
    typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
  );
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : {}));
  if (url.origin === "https://oauth2.googleapis.com" && url.pathname === "/token") {
    // Read a copy, so the real fetch still has the body when this isn't the fake login.
    const body =
      init?.body !== undefined
        ? String(init.body)
        : input instanceof Request
          ? await input.clone().text()
          : "";
    if (new URLSearchParams(body).get("refresh_token") === FAKE_REFRESH) {
      return json(200, { access_token: FAKE_ACCESS, expires_in: 3599 });
    }
    return realFetch(input, init);
  }
  if (headers.get("authorization") !== `Bearer ${FAKE_ACCESS}`) return realFetch(input, init);
  if (url.origin === "https://openidconnect.googleapis.com") {
    return json(200, { sub: "e2e-fake-merchant-user" });
  }
  if (url.origin === "https://merchantapi.googleapis.com") return answer(url);
  return realFetch(input, init);
};
