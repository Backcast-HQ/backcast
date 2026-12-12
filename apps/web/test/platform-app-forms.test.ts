// The Apps forms' rules: every app has a client ID, and Google Ads developer tokens are gone.
import { describe, expect, it } from "vitest";
import { APP_KINDS, KIND_ORDER, NewAppForm } from "../lib/platform-app-forms.ts";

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
