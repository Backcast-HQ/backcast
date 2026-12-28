// Google and Microsoft for tests: a trip through Better Auth's own routes, with each provider's token
// endpoint answered here by an ID token for whoever the test says came back.
import { vi } from "vitest";
import type { createAuth } from "../src/index.ts";

export const BASE = "http://localhost:3000";
export const PROVIDERS = {
  google: { clientId: "test-client", clientSecret: "test-secret" },
  microsoft: { clientId: "test-client", clientSecret: "test-secret" },
};

type Created = ReturnType<typeof createAuth>;

const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

export interface Claims {
  /** Google's id for the person, and Microsoft's. */
  sub: string;
  email: string;
  /** Whether the provider vouches for the address, in its own way of saying so. */
  vouched: boolean;
}

const claimsFor = (provider: "google" | "microsoft", { sub, email, vouched }: Claims) =>
  provider === "google"
    ? { iss: "https://accounts.google.com", sub, email, email_verified: vouched }
    : {
        iss: "https://login.microsoftonline.com/t/v2.0",
        oid: sub,
        sub: `pairwise-${sub}`,
        email,
        ...(vouched ? { xms_edov: true } : {}),
      };

export interface Back {
  status: number;
  location: string;
  /** Every cookie the answer set, by name. */
  cookies: Map<string, string>;
  setCookies: string[];
}

export function cookiesIn(headers: Headers): Map<string, string> {
  return new Map(
    headers.getSetCookie().map((c) => {
      const [pair = ""] = c.split(";");
      const at = pair.indexOf("=");
      return [pair.slice(0, at), pair.slice(at + 1)];
    }),
  );
}

/** Off to the provider and back as `claims`. `during` runs just before the callback is called. */
export async function trip(
  created: Created,
  provider: "google" | "microsoft",
  claims: Claims,
  { callbackURL = "/w/home", start }: { callbackURL?: string; start?: Response } = {},
): Promise<Back> {
  const began =
    start ??
    (await created.auth.handler(
      new Request(`${BASE}/api/auth/sign-in/social`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: BASE },
        body: JSON.stringify({ provider, callbackURL, errorCallbackURL: "/sign-in" }),
      }),
    ));
  const { url } = (await began.clone().json()) as { url: string };
  const state = new URL(url).searchParams.get("state") ?? "";
  const cookie = [...cookiesIn(began.headers)].map(([k, v]) => `${k}=${v}`).join("; ");
  const realFetch = globalThis.fetch;
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const target = input instanceof Request ? input.url : String(input);
    if (!/^https:\/\/(oauth2\.googleapis|login\.microsoftonline)\.com\//.test(target)) {
      return realFetch(input, init);
    }
    const token = { aud: "test-client", name: "Someone", ...claimsFor(provider, claims) };
    return Response.json({
      access_token: "access-token",
      token_type: "Bearer",
      expires_in: 3600,
      id_token: `${part({ alg: "none", typ: "JWT" })}.${part(token)}.`,
    });
  });
  try {
    const back = await created.auth.handler(
      new Request(`${BASE}/api/auth/callback/${provider}?code=c&state=${state}`, {
        headers: { cookie },
      }),
    );
    return {
      status: back.status,
      location: back.headers.get("location") ?? "",
      cookies: cookiesIn(back.headers),
      setCookies: back.headers.getSetCookie(),
    };
  } finally {
    spy.mockRestore();
  }
}
