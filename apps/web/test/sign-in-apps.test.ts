// Which apps a person can sign in through, and opening one: the workspace's apps (mocked here; the
// database side is tested in packages/db), and the server's own Google client from the environment.
import type { PlatformApp, PlatformAppKind, ScopedTx, Vault } from "@backcast/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

const apps: (PlatformApp & { secret: string })[] = [];

vi.mock("@backcast/db", () => ({
  listPlatformApps: async (_tx: unknown, kind?: PlatformAppKind) =>
    apps.filter((a) => !kind || a.kind === kind).map(({ secret: _s, ...a }) => a),
  openPlatformApp: async (_tx: unknown, _vault: unknown, id: string, kind: PlatformAppKind) =>
    apps.find((a) => a.id === id && a.kind === kind) ?? null,
}));

const { canSignIn, SERVER_GOOGLE_CLIENT, signInApp, signInChoices } =
  await import("../lib/sign-in-apps.ts");

const tx = {} as ScopedTx;
const vault = {} as Vault;
const GOOGLE = {
  BACKCAST_GOOGLE_CLIENT_ID: "google-client.example",
  BACKCAST_GOOGLE_CLIENT_SECRET: "google-secret-not-real",
};
const app = (id: string, kind: PlatformAppKind, label: string, clientId: string | null) => ({
  id,
  kind,
  label,
  clientId,
  secret: `${label}-secret-not-real`,
  createdAt: new Date("2026-12-09T00:00:00Z"),
});
const SHOP_A = "00000000-0000-4000-8000-00000000000a";
const SHOP_B = "00000000-0000-4000-8000-00000000000b";
const META = "00000000-0000-4000-8000-00000000000c";
const GCLIENT_1 = "00000000-0000-4000-8000-0000000000d1";
const GCLIENT_2 = "00000000-0000-4000-8000-0000000000d2";
const TOKEN_1 = "00000000-0000-4000-8000-000000000001";
const TOKEN_2 = "00000000-0000-4000-8000-000000000002";

beforeEach(() => {
  apps.length = 0;
  apps.push(
    app(SHOP_A, "shopify", "Agency app", "shop-a"),
    app(SHOP_B, "shopify", "Brand B app", "shop-b"),
    app(META, "meta", "Meta app", "1234"),
    app(GCLIENT_1, "google", "Agency client", "gclient-1.example"),
    app(GCLIENT_2, "google", "Second client", "gclient-2.example"),
    app(TOKEN_1, "google-ads", "Manager one", null),
    app(TOKEN_2, "google-ads", "Manager two", null),
  );
});

describe("sign-in choices", () => {
  it("offer every app of the platform's kind", async () => {
    expect(await signInChoices(tx, "shopify", GOOGLE)).toEqual({
      apps: [
        { appId: SHOP_A, label: "Agency app" },
        { appId: SHOP_B, label: "Brand B app" },
      ],
    });
    expect(await signInChoices(tx, "meta-ads", GOOGLE)).toEqual({
      apps: [{ appId: META, label: "Meta app" }],
    });
    expect(await signInChoices(tx, "klaviyo", GOOGLE)).toEqual({ apps: [] });
  });

  it("offer the workspace's Google clients, then the server's, and for Google Ads every token", async () => {
    expect(await signInChoices(tx, "ga4", GOOGLE)).toEqual({
      apps: [
        { appId: GCLIENT_1, label: "Agency client" },
        { appId: GCLIENT_2, label: "Second client" },
        { appId: null, label: SERVER_GOOGLE_CLIENT },
      ],
    });
    const ads = await signInChoices(tx, "google-ads", {});
    expect(ads).toEqual({
      apps: [
        { appId: GCLIENT_1, label: "Agency client" },
        { appId: GCLIENT_2, label: "Second client" },
      ],
      tokens: [
        { appId: TOKEN_1, label: "Manager one" },
        { appId: TOKEN_2, label: "Manager two" },
      ],
    });
    expect(canSignIn(ads)).toBe(true);
  });

  it("can't sign in without a client, or to Google Ads without a token", async () => {
    apps.splice(0, apps.length, ...apps.filter((a) => a.kind !== "google"));
    expect(canSignIn(await signInChoices(tx, "ga4", {}))).toBe(false);
    expect(canSignIn(await signInChoices(tx, "ga4", GOOGLE))).toBe(true);
    apps.splice(0, apps.length, ...apps.filter((a) => a.kind !== "google-ads"));
    expect(canSignIn(await signInChoices(tx, "google-ads", GOOGLE))).toBe(false);
  });
});

describe("opening an app to sign in with", () => {
  it("gives a workspace app's own credentials", async () => {
    expect(await signInApp(tx, vault, "shopify", SHOP_B, undefined, GOOGLE)).toMatchObject({
      family: "shopify",
      appId: SHOP_B,
      clientId: "shop-b",
      clientSecret: "Brand B app-secret-not-real",
    });
  });

  it("pairs any Google client with any developer token", async () => {
    expect(await signInApp(tx, vault, "google-ads", GCLIENT_2, TOKEN_1, {})).toMatchObject({
      family: "google",
      appId: GCLIENT_2,
      clientId: "gclient-2.example",
      clientSecret: "Second client-secret-not-real",
      tokenId: TOKEN_1,
      developerToken: "Manager one-secret-not-real",
    });
    expect(await signInApp(tx, vault, "google-ads", undefined, TOKEN_2, GOOGLE)).toMatchObject({
      appId: null,
      clientId: GOOGLE.BACKCAST_GOOGLE_CLIENT_ID,
      developerToken: "Manager two-secret-not-real",
    });
    expect(await signInApp(tx, vault, "gsc", GCLIENT_1, undefined, {})).toMatchObject({
      appId: GCLIENT_1,
      clientId: "gclient-1.example",
    });
  });

  it("refuses an app of another kind, a missing one, or none where one is needed", async () => {
    expect(await signInApp(tx, vault, "meta-ads", SHOP_A, undefined, GOOGLE)).toBeNull();
    expect(await signInApp(tx, vault, "shopify", undefined, undefined, GOOGLE)).toBeNull();
    // Google Ads needs a token, and a token in the token's place.
    expect(await signInApp(tx, vault, "google-ads", GCLIENT_1, undefined, GOOGLE)).toBeNull();
    expect(await signInApp(tx, vault, "google-ads", GCLIENT_1, META, GOOGLE)).toBeNull();
    expect(await signInApp(tx, vault, "google-ads", TOKEN_1, TOKEN_2, GOOGLE)).toBeNull();
    // A token only goes with Google Ads.
    expect(await signInApp(tx, vault, "ga4", GCLIENT_1, TOKEN_1, GOOGLE)).toBeNull();
    // No server client set: nothing without a workspace client.
    expect(await signInApp(tx, vault, "ga4", undefined, undefined, {})).toBeNull();
    expect(await signInApp(tx, vault, "klaviyo", undefined, undefined, GOOGLE)).toBeNull();
  });
});
