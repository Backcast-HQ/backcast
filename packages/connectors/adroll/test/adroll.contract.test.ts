import { describeConnectorContract, testContext } from "@backcast/connectors-sdk/testing";
import { connector } from "../src/index.ts";
import recordings from "./fixtures/recordings.json";

interface Recording {
  method: string;
  url: string;
  /** The GraphQL query and variables: every query posts to the same URL, so the body tells them apart. */
  request: unknown;
  body: unknown;
}

/** Replays by method, URL and the exact query and variables posted. */
async function replay(req: Request): Promise<Response> {
  const posted = JSON.stringify(JSON.parse(await req.text()));
  const hit = (recordings as Recording[]).find(
    (r) => r.method === req.method && r.url === req.url && JSON.stringify(r.request) === posted,
  );
  if (!hit) throw new Error(`No recording for ${req.method} ${req.url} ${posted}`);
  return new Response(JSON.stringify(hit.body));
}

describeConnectorContract(connector, {
  today: "2026-12-07",
  context: () =>
    testContext({
      config: { advertisableId: "DEMOADVERTISABLE000001" },
      credentials: {
        clientId: "demo-client-id",
        clientSecret: "demo-client-secret",
        refreshToken: "demo-refresh-token",
        accessToken: "demo-access-token",
      },
      http: replay,
      accountTimeZone: "UTC",
    }),
});
