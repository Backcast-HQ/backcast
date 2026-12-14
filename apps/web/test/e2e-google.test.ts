// The browser checks' stand-in for Google answers only when asked for, and never in production;
// everything else goes out through the guarded network, never the global fetch (ADR 0040).
import { PermanentError } from "@backcast/connectors-sdk";
import { privateAddressIn } from "@backcast/connectors-sdk/egress";
import { afterEach, describe, expect, it, vi } from "vitest";
import { connectHttp } from "../lib/e2e-google.ts";

const metadata = new Request(
  "https://sheets.googleapis.com/v4/spreadsheets/1E2eSheetPhone0000000000000",
);

describe("connectHttp", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("goes to the network unless the fake is on, and always in production", async () => {
    const network = vi.fn(async () => new Response("network"));
    for (const env of [
      {},
      { BACKCAST_E2E_FAKE_GOOGLE: "on", NODE_ENV: "production" },
      { BACKCAST_E2E_FAKE_GOOGLE: "yes" },
    ]) {
      expect(await (await connectHttp(env, network)(metadata)).text()).toBe("network");
    }
    expect(network).toHaveBeenCalledTimes(3);
  });

  it("answers Google's endpoints as a login per refresh token, and a fixture sheet", async () => {
    const guarded = vi.fn(async () => new Response("guarded"));
    const network = vi.fn(async () => new Response("network"));
    const http = connectHttp(
      { BACKCAST_E2E_FAKE_GOOGLE: "on", NODE_ENV: "development" },
      guarded,
      network,
    );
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
    // Anything else goes to the other platforms' stand-ins, which patch the global fetch.
    await http(new Request("https://example.com/"));
    expect(network).toHaveBeenCalledTimes(1);
    expect(guarded).not.toHaveBeenCalled();
  });

  it("by default refuses private addresses, and never sends through the global fetch", async () => {
    const global = vi.fn(async () => new Response("wrapped"));
    vi.stubGlobal("fetch", global);
    for (const env of [{}, { BACKCAST_E2E_FAKE_GOOGLE: "on", NODE_ENV: "production" }]) {
      for (const url of [
        "http://169.254.169.254/latest/meta-data/",
        "http://127.0.0.1:5432/",
        "http://localhost:5432/",
      ]) {
        const failed = await connectHttp(env)(new Request(url)).catch((e: unknown) => e);
        expect(failed).toBeInstanceOf(PermanentError);
        expect(privateAddressIn(failed)).not.toBeNull();
      }
    }
    expect(global).not.toHaveBeenCalled();
  });
});
