import { PermanentError, ReauthRequiredError, TransientError } from "@backcast/connectors-sdk";
import { describe, expect, it } from "vitest";
import { authorization, klaviyoCredentials } from "../src/api.ts";
import { refreshKlaviyo, TOKEN_URL } from "../src/index.ts";

// Obviously fake values: Klaviyo is never called.
const install = {
  clientId: "klaviyo-client-not-real",
  clientSecret: "klaviyo-secret-not-real",
  refreshToken: "klaviyo-refresh-not-real",
  accessToken: "klaviyo-access-not-real",
};
const NOW = Date.parse("2026-12-11T12:00:00Z");

function ctx(credentials: unknown, reply: { status?: number; body: unknown }) {
  const sent: Request[] = [];
  return {
    sent,
    ctx: {
      loginId: "login-1",
      credentials: klaviyoCredentials.parse(credentials),
      http: async (r: Request) => {
        sent.push(r);
        return Response.json(reply.body, { status: reply.status ?? 200 });
      },
      log: () => {},
      signal: new AbortController().signal,
    },
  };
}

describe("klaviyo credentials", () => {
  it("take a private API key or an OAuth app's install", () => {
    expect(klaviyoCredentials.parse({ apiKey: "pk_abc" })).toEqual({ apiKey: "pk_abc" });
    expect(klaviyoCredentials.parse(install)).toEqual(install);
    // A pasted key that isn't one is named by its field.
    const bad = klaviyoCredentials.safeParse({ apiKey: "nope" });
    expect(bad.error?.issues[0]?.path).toEqual(["apiKey"]);
  });

  it("send a key as Klaviyo's own header and a token as a bearer", () => {
    expect(authorization({ apiKey: "pk_abc" })).toBe("Klaviyo-API-Key pk_abc");
    expect(authorization(install)).toBe("Bearer klaviyo-access-not-real");
  });
});

describe("refreshKlaviyo", () => {
  it("trades the refresh token with the app's Basic header, keeping a rotated one", async () => {
    const { ctx: c, sent } = ctx(install, {
      body: { access_token: "new-access", refresh_token: "new-refresh", expires_in: 3600 },
    });
    expect(await refreshKlaviyo(c, () => NOW)).toEqual({
      credentials: { ...install, accessToken: "new-access", refreshToken: "new-refresh" },
      expiresAt: "2026-12-11T13:00:00.000Z",
    });
    const request = sent[0];
    expect(request?.url).toBe(TOKEN_URL);
    expect(request?.headers.get("authorization")).toBe(
      `Basic ${Buffer.from("klaviyo-client-not-real:klaviyo-secret-not-real").toString("base64")}`,
    );
    const body = new URLSearchParams((await request?.text()) ?? "");
    expect(Object.fromEntries(body)).toEqual({
      grant_type: "refresh_token",
      refresh_token: "klaviyo-refresh-not-real",
    });
  });

  it("keeps the refresh token when Klaviyo sends none back", async () => {
    const { ctx: c } = ctx(install, { body: { access_token: "new-access", expires_in: 3600 } });
    const next = await refreshKlaviyo(c, () => NOW);
    expect(next.credentials).toEqual({ ...install, accessToken: "new-access" });
  });

  it("needs a sign-in when the install is gone, and a new key for a key", async () => {
    const gone = ctx(install, { status: 400, body: { error: "invalid_grant" } });
    await expect(refreshKlaviyo(gone.ctx)).rejects.toBeInstanceOf(ReauthRequiredError);
    const key = ctx({ apiKey: "pk_abc" }, { body: {} });
    await expect(refreshKlaviyo(key.ctx)).rejects.toBeInstanceOf(ReauthRequiredError);
    expect(key.sent).toHaveLength(0);
  });

  it("needs a sign-in after the app's secret is rotated, since each login holds its own copy", async () => {
    const rotated = ctx(install, { status: 401, body: { error: "invalid_client" } });
    const error = await refreshKlaviyo(rotated.ctx).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ReauthRequiredError);
    expect(String(error)).not.toContain("not-real");
  });

  it("retries Klaviyo's outages and stops on a request it refuses", async () => {
    const down = ctx(install, { status: 503, body: {} });
    await expect(refreshKlaviyo(down.ctx)).rejects.toBeInstanceOf(TransientError);
    const bad = ctx(install, { status: 400, body: { error: "invalid_request" } });
    const error = await refreshKlaviyo(bad.ctx).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PermanentError);
    expect(String(error)).not.toContain("not-real");
  });
});
