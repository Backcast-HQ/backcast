// A stand-in for the YouTube Data and Analytics APIs, loaded into the e2e app with `node --import`
// (see playwright.config.ts), so the browser checks can add a YouTube login and pick its channel
// without reaching Google. Google's token and userinfo calls are answered by lib/e2e-google.ts,
// which trades a refresh token for `e2e-<refresh token>`. This answers only those access tokens
// for its own refresh tokens, one channel each, and passes every other request to the real fetch
// untouched. Test-only: nothing in the app loads it.

const PREFIX = "Bearer e2e-e2e-fake-youtube-";
const DATA = "https://www.googleapis.com/youtube/v3";
const ANALYTICS = "https://youtubeanalytics.googleapis.com/v2/reports";
const METRICS = [
  "views",
  "estimatedMinutesWatched",
  "likes",
  "comments",
  "shares",
  "subscribersGained",
  "subscribersLost",
];

/** Each project's login owns one invented channel, as a Brand Account sign-in does. */
const CHANNELS = {
  phone: { id: "UCe2eFakeChannelPhone001", title: "E2E Kitchen Videos", handle: "@e2ekitchen" },
  desktop: { id: "UCe2eFakeChannelDesk0001", title: "E2E Garden Videos", handle: "@e2egarden" },
  // "Connect Google"'s (e2e/connect-google.spec.ts), signed in with other Google products.
  gphone: { id: "UCe2eFakeChannelGPhone01", title: "E2E Bakery Videos", handle: "@e2ebakery" },
  gdesktop: { id: "UCe2eFakeChannelGDesk001", title: "E2E Pottery Videos", handle: "@e2epottery" },
  // e2e/integrations-logins.spec.ts's, signed in on Integrations with no brand.
  iphone: {
    id: "UCe2eFakeChannelIPhone01",
    title: "E2E Integrations phone Videos",
    handle: "@e2eiphone",
  },
  idesktop: {
    id: "UCe2eFakeChannelIDesk001",
    title: "E2E Integrations desktop Videos",
    handle: "@e2eidesk",
  },
};

/** The channel a fake login's suffix owns; none for any other suffix. */
const channelOf = (suffix) => (Object.hasOwn(CHANNELS, suffix) ? CHANNELS[suffix] : undefined);

const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const channelItem = (c) => ({
  kind: "youtube#channel",
  id: c.id,
  snippet: { title: c.title, customUrl: c.handle },
  statistics: { subscriberCount: "1230", hiddenSubscriberCount: false, videoCount: "42" },
});

function answer(url, channel) {
  const path = url.origin + url.pathname;
  if (path === `${DATA}/channels`) {
    const asked = url.searchParams.get("id");
    const mine = url.searchParams.get("mine") === "true";
    return json(200, { items: mine || asked === channel.id ? [channelItem(channel)] : [] });
  }
  if (path === ANALYTICS) {
    // The login reads only its own channel; another is Google's 403.
    if (url.searchParams.get("ids") !== `channel==${channel.id}`) {
      return json(403, {
        error: { code: 403, message: "Forbidden", errors: [{ reason: "forbidden" }] },
      });
    }
    const dims = (url.searchParams.get("dimensions") ?? "").split(",").filter(Boolean);
    return json(200, {
      kind: "youtubeAnalytics#resultTable",
      columnHeaders: [
        ...dims.map((name) => ({ name, columnType: "DIMENSION", dataType: "STRING" })),
        ...METRICS.map((name) => ({ name, columnType: "METRIC", dataType: "INTEGER" })),
      ],
      rows: [],
    });
  }
  if (path === `${DATA}/videos`) return json(200, { items: [] });
  return json(404, { error: { code: 404, message: "Not found." } });
}

const realFetch = globalThis.fetch;

globalThis.fetch = async function fetch(input, init) {
  const url = new URL(
    typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
  );
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : {}));
  if (url.origin === "https://oauth2.googleapis.com" && url.pathname === "/token") {
    // The same trade lib/e2e-google.ts makes under `next dev`, for this fake's logins only. Read
    // a copy, so the real fetch still has the body when this isn't one of them.
    const body =
      init?.body !== undefined
        ? String(init.body)
        : input instanceof Request
          ? await input.clone().text()
          : "";
    const refresh = new URLSearchParams(body).get("refresh_token") ?? "";
    if (
      refresh.startsWith("e2e-fake-youtube-") &&
      channelOf(refresh.slice("e2e-fake-youtube-".length))
    ) {
      return json(200, { access_token: `e2e-${refresh}`, expires_in: 3599 });
    }
    return realFetch(input, init);
  }
  const auth = headers.get("authorization") ?? "";
  const channel = auth.startsWith(PREFIX) ? channelOf(auth.slice(PREFIX.length)) : undefined;
  if (channel && url.origin === "https://openidconnect.googleapis.com") {
    return json(200, { sub: `e2e-youtube-${channel.id}` });
  }
  const google =
    url.origin === "https://www.googleapis.com" ||
    url.origin === "https://youtubeanalytics.googleapis.com";
  if (channel && google) return answer(url, channel);
  return realFetch(input, init);
};
