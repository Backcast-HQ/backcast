// lib/security-headers.ts: the fixed headers, the policy each response carries, and the sites a
// form's redirect may reach.
import { REGION_NAMES as AMAZON_REGIONS } from "@backcast/connector-amazon-ads";
import { describe, expect, it } from "vitest";
import { authorizeUrl, OAUTH_PROVIDERS } from "../lib/oauth.ts";
import {
  contentSecurityPolicy,
  FORM_TARGETS,
  newNonce,
  SECURITY_HEADERS,
} from "../lib/security-headers.ts";

/** The policy's directives by name. */
function directives(policy: string): Map<string, string[]> {
  return new Map(
    policy.split(";").map((d) => {
      const [name = "", ...values] = d.trim().split(/\s+/);
      return [name, values];
    }),
  );
}

/** Whether a CSP source expression (an origin, or https://*.host) allows this URL. */
function allows(source: string, url: URL): boolean {
  const wild = /^https:\/\/\*\.(.+)$/.exec(source);
  if (wild) return url.protocol === "https:" && url.hostname.endsWith(`.${wild[1]}`);
  return url.origin === source;
}

const PROD = { nonce: "bm9uY2U=", dev: false, https: true };

describe("security headers", () => {
  it("forbid framing and sniffing, trim the referrer and turn device features off", () => {
    expect(SECURITY_HEADERS["x-frame-options"]).toBe("DENY");
    expect(SECURITY_HEADERS["x-content-type-options"]).toBe("nosniff");
    expect(SECURITY_HEADERS["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    const features = SECURITY_HEADERS["permissions-policy"] ?? "";
    for (const feature of ["camera", "microphone", "geolocation", "payment"]) {
      expect(features).toContain(`${feature}=()`);
    }
  });

  it("run only scripts with this request's nonce, and never framed", () => {
    const d = directives(contentSecurityPolicy(PROD));
    expect(d.get("default-src")).toEqual(["'self'"]);
    expect(d.get("script-src")).toEqual(["'self'", "'nonce-bm9uY2U='", "'strict-dynamic'"]);
    expect(d.get("object-src")).toEqual(["'none'"]);
    expect(d.get("base-uri")).toEqual(["'self'"]);
    expect(d.get("frame-ancestors")).toEqual(["'none'"]);
    expect(d.get("connect-src")).toEqual(["'self'"]);
    expect(d.get("img-src")).toEqual(["'self'", "data:", "blob:"]);
    expect(d.get("form-action")?.[0]).toBe("'self'");
    // Nothing that runs strings as code, and no inline script without the nonce.
    expect(d.get("script-src")).not.toContain("'unsafe-eval'");
    expect(d.get("script-src")).not.toContain("'unsafe-inline'");
  });

  it("allow eval only under next dev, where React needs it", () => {
    const d = directives(contentSecurityPolicy({ ...PROD, dev: true }));
    expect(d.get("script-src")).toContain("'unsafe-eval'");
  });

  it("upgrade insecure loads only when the app is served over https", () => {
    expect(directives(contentSecurityPolicy(PROD)).has("upgrade-insecure-requests")).toBe(true);
    const plain = directives(contentSecurityPolicy({ ...PROD, https: false }));
    expect(plain.has("upgrade-insecure-requests")).toBe(false);
  });

  it("make a fresh 128-bit nonce each time", () => {
    const a = newNonce();
    expect(atob(a)).toHaveLength(16);
    expect(newNonce()).not.toBe(a);
  });

  it("lets a workspace's host send a form on to the shared host, and nowhere else new", () => {
    const plain = directives(contentSecurityPolicy(PROD)).get("form-action") ?? [];
    const shared = directives(
      contentSecurityPolicy({ ...PROD, sharedOrigin: "https://app.example.com" }),
    ).get("form-action");
    expect(shared).toEqual(["'self'", "https://app.example.com", ...plain.slice(1)]);
  });

  it("let every platform's consent page take a connect form's redirect", () => {
    const targets = directives(contentSecurityPolicy(PROD)).get("form-action") ?? [];
    expect(targets).toEqual(["'self'", ...FORM_TARGETS]);
    const app = { clientId: "client-not-real", clientSecret: "secret-not-real" };
    const urls: URL[] = [];
    for (const [provider, spec] of Object.entries(OAUTH_PROVIDERS)) {
      const signIn = { ...app, family: spec.family, scopes: spec.scopes };
      const args = ["https://t.example/cb", "st", "shop-e2e.myshopify.com", "challenge"] as const;
      if (spec.family === "amazon") {
        for (const region of AMAZON_REGIONS) {
          urls.push(authorizeUrl(provider, signIn, ...args, region));
        }
      } else {
        urls.push(authorizeUrl(provider, signIn, ...args));
      }
    }
    // Sign-in with Google or Microsoft (@backcast/auth, through Better Auth).
    urls.push(new URL("https://accounts.google.com/o/oauth2/v2/auth"));
    urls.push(new URL("https://login.microsoftonline.com/common/oauth2/v2.0/authorize"));
    for (const url of urls) {
      expect(
        FORM_TARGETS.some((t) => allows(t, url)),
        url.origin,
      ).toBe(true);
    }
    // Nothing on plain http, and no catch-all.
    expect(FORM_TARGETS.every((t) => t.startsWith("https://") && t !== "https:")).toBe(true);
  });
});
