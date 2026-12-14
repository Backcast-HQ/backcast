// The browser checks' stand-in for Google answers only when asked for, and never in production.
import { afterEach, describe, expect, it, vi } from "vitest";
import { connectHttp, e2eGrantCode } from "../lib/e2e-google.ts";

const metadata = new Request(
  "https://sheets.googleapis.com/v4/spreadsheets/1E2eSheetPhone0000000000000",
);

describe("connectHttp", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("goes to the network unless the fake is on, and always in production", async () => {
    const network = vi.fn(async () => new Response("network"));
    vi.stubGlobal("fetch", network);
    for (const env of [
      {},
      { BACKCAST_E2E_FAKE_GOOGLE: "on", NODE_ENV: "production" },
      { BACKCAST_E2E_FAKE_GOOGLE: "yes" },
    ]) {
      expect(await (await connectHttp(env)(metadata)).text()).toBe("network");
    }
    expect(network).toHaveBeenCalledTimes(3);
  });

  it("answers Google's endpoints as a login per refresh token, and a fixture sheet", async () => {
    const network = vi.fn(async () => new Response("network"));
    vi.stubGlobal("fetch", network);
    const http = connectHttp({ BACKCAST_E2E_FAKE_GOOGLE: "on", NODE_ENV: "development" });
    const token = (await (
      await http(
        new Request("https://oauth2.googleapis.com/token", {
          method: "POST",
          body: new URLSearchParams({ refresh_token: "phone" }),
        }),
      )
    ).json()) as { access_token: string };
    const me = await http(
      new Request("https://openidconnect.googleapis.com/v1/userinfo", {
        headers: { Authorization: `Bearer ${token.access_token}` },
      }),
    );
    expect(await me.json()).toEqual({ sub: "e2e-phone" });
    expect(await (await http(metadata)).json()).toMatchObject({
      properties: { title: "E2E media plan" },
    });
    const other = await http(new Request("https://sheets.googleapis.com/v4/spreadsheets/1Other"));
    expect(other.status).toBe(404);
    await http(new Request("https://example.com/"));
    expect(network).toHaveBeenCalledTimes(1);
  });

  it("trades a spec's sign-in code for its refresh token and scopes, and refuses any other", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("network")),
    );
    const http = connectHttp({ BACKCAST_E2E_FAKE_GOOGLE: "on", NODE_ENV: "development" });
    const trade = (code: string) =>
      http(
        new Request("https://oauth2.googleapis.com/token", {
          method: "POST",
          body: new URLSearchParams({ grant_type: "authorization_code", code }),
        }),
      );
    const ok = await trade(e2eGrantCode("rt-phone", "openid scope-a"));
    expect(await ok.json()).toMatchObject({ refresh_token: "rt-phone", scope: "openid scope-a" });
    expect((await trade("not-ours")).status).toBe(400);
    expect((await trade("e2e-grant.bad")).status).toBe(400);
  });
});
