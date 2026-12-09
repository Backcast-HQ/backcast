// Which apps a person can sign in through, and opening one: the workspace's apps (mocked here; the
// database side is tested in packages/db) and Google's client from the environment.
import type { PlatformApp, PlatformAppKind, ScopedTx, Vault } from "@backcast/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

const apps: (PlatformApp & { secret: string })[] = [];

vi.mock("@backcast/db", () => ({
  listPlatformApps: async (_tx: unknown, kind?: PlatformAppKind) =>
    apps.filter((a) => !kind || a.kind === kind).map(({ secret: _s, ...a }) => a),
  openPlatformApp: async (_tx: unknown, _vault: unknown, id: string, kind: PlatformAppKind) =>
    apps.find((a) => a.id === id && a.kind === kind) ?? null,
}));

const { signInApp, signInChoices } = await import("../lib/sign-in-apps.ts");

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
const TOKEN_1 = "00000000-0000-4000-8000-000000000001";
const TOKEN_2 = "00000000-0000-4000-8000-000000000002";

beforeEach(() => {
  apps.length = 0;
  apps.push(
    app(SHOP_A, "shopify", "Agency app", "shop-a"),
    app(SHOP_B, "shopify", "Brand B app", "shop-b"),
    app(META, "meta", "Meta app", "1234"),
    app(TOKEN_1, "google-ads", "Manager one", null),
    app(TOKEN_2, "google-ads", "Manager two", null),
  );
});

describe("sign-in choices", () => {
  it("offer every app of the platform's kind", async () => {
    expect(await signInChoices(tx, "shopify", GOOGLE)).toEqual([
      { appId: SHOP_A, label: "Agency app" },
      { appId: SHOP_B, label: "Brand B app" },
    ]);
    expect(await signInChoices(tx, "meta-ads", GOOGLE)).toEqual([
      { appId: META, label: "Meta app" },
    ]);
    expect(await signInChoices(tx, "klaviyo", GOOGLE)).toEqual([]);
  });

  it("offer Google's client, and for Google Ads one choice per developer token", async () => {
    expect(await signInChoices(tx, "ga4", GOOGLE)).toEqual([{ appId: null, label: "Google" }]);
    expect(await signInChoices(tx, "google-ads", GOOGLE)).toEqual([
      { appId: TOKEN_1, label: "Manager one" },
      { appId: TOKEN_2, label: "Manager two" },
    ]);
    // Without the operator's Google client, nothing Google can be signed in to.
    expect(await signInChoices(tx, "ga4", {})).toEqual([]);
    expect(await signInChoices(tx, "google-ads", {})).toEqual([]);
  });
});

describe("opening an app to sign in with", () => {
  it("gives a workspace app's own credentials", async () => {
    expect(await signInApp(tx, vault, "shopify", SHOP_B, GOOGLE)).toMatchObject({
      family: "shopify",
      appId: SHOP_B,
      clientId: "shop-b",
      clientSecret: "Brand B app-secret-not-real",
    });
  });

  it("pairs Google's client with the chosen developer token", async () => {
    expect(await signInApp(tx, vault, "google-ads", TOKEN_2, GOOGLE)).toMatchObject({
      family: "google",
      appId: TOKEN_2,
      clientId: GOOGLE.BACKCAST_GOOGLE_CLIENT_ID,
      developerToken: "Manager two-secret-not-real",
    });
    expect(await signInApp(tx, vault, "ga4", undefined, GOOGLE)).toMatchObject({
      appId: null,
      clientId: GOOGLE.BACKCAST_GOOGLE_CLIENT_ID,
    });
  });

  it("refuses an app of another kind, a missing one, or none where one is needed", async () => {
    expect(await signInApp(tx, vault, "meta-ads", SHOP_A, GOOGLE)).toBeNull();
    expect(await signInApp(tx, vault, "shopify", undefined, GOOGLE)).toBeNull();
    expect(await signInApp(tx, vault, "google-ads", undefined, GOOGLE)).toBeNull();
    expect(await signInApp(tx, vault, "google-ads", META, GOOGLE)).toBeNull();
    // Google's own client takes no app.
    expect(await signInApp(tx, vault, "ga4", TOKEN_1, GOOGLE)).toBeNull();
    expect(await signInApp(tx, vault, "google-ads", TOKEN_1, {})).toBeNull();
    expect(await signInApp(tx, vault, "klaviyo", undefined, GOOGLE)).toBeNull();
  });
});
