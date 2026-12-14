// The Apps forms' rules: every app has a client ID, and Google Ads developer tokens are gone.
import { describe, expect, it } from "vitest";
import {
  APP_KINDS,
  KIND_ORDER,
  NewAppForm,
  readMicrosoftAppSecret,
  sealedSecret,
} from "../lib/platform-app-forms.ts";

const form = { slug: "demo", label: "Agency client", secret: "e2e-only-secret" };

describe("adding an app", () => {
  it("needs a client ID, named as the platform names it", () => {
    const missing = NewAppForm.safeParse({ ...form, kind: "meta" });
    expect(missing.success).toBe(false);
    expect(missing.error?.issues[0]).toMatchObject({
      path: ["clientId"],
      message: "Enter the App ID.",
    });
    const blank = NewAppForm.safeParse({ ...form, kind: "google", clientId: "  " });
    expect(blank.error?.issues[0]?.message).toBe("Enter the Client ID.");
    expect(
      NewAppForm.parse({ ...form, kind: "google", clientId: " id.apps.example " }).clientId,
    ).toBe("id.apps.example");
  });

  it("takes no Google Ads developer token (Google retired them)", () => {
    expect(NewAppForm.safeParse({ ...form, kind: "google-ads", clientId: "x" }).success).toBe(
      false,
    );
    expect(Object.keys(APP_KINDS)).not.toContain("google-ads");
    expect(KIND_ORDER).not.toContain("google-ads");
  });

  it("tells a Google client's owner which access level Google Ads needs, and links Google's page", () => {
    expect(APP_KINDS.google.help).toMatch(/Explorer, Basic or Standard access/);
    expect(APP_KINDS.google.helpLink?.href).toBe(
      "https://developers.google.com/google-ads/api/docs/api-policy/access-levels",
    );
  });
});

describe("Microsoft apps", () => {
  const microsoft = {
    ...form,
    kind: "microsoft",
    clientId: "00000000-0000-4000-8000-00000000c11e",
  };

  it("need a developer token beside the client secret", () => {
    const missing = NewAppForm.safeParse(microsoft);
    expect(missing.error?.issues[0]).toMatchObject({
      path: ["developerToken"],
      message: "Enter the developer token.",
    });
    expect(KIND_ORDER).toContain("microsoft");
    // Other kinds ignore it.
    expect(NewAppForm.safeParse({ ...form, kind: "meta", clientId: "1" }).success).toBe(true);
  });

  it("seal the client secret and developer token as one, and open them again", () => {
    const parsed = NewAppForm.parse({ ...microsoft, developerToken: " token-not-real " });
    const sealed = sealedSecret(parsed);
    expect(readMicrosoftAppSecret(sealed)).toEqual({
      clientSecret: "e2e-only-secret",
      developerToken: "token-not-real",
    });
    expect(readMicrosoftAppSecret("just-a-secret")).toBeNull();
    expect(sealedSecret({ kind: "meta", secret: "s", developerToken: "" })).toBe("s");
  });
});
