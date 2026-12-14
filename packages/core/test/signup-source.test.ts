import { describe, expect, it } from "vitest";
import {
  cleanSignupSource,
  SIGNUP_SOURCE_COOKIE,
  SIGNUP_SOURCE_MAX_LENGTH,
  signupSourceCookieValue,
  signupSourceFromCookieHeader,
  signupSourceFromParams,
} from "../src/signup-source.ts";

const params = (query: string) => new URLSearchParams(query);

describe("signupSourceFromParams", () => {
  it("keeps utm_source, utm_medium and utm_campaign, and nothing else", () => {
    expect(
      signupSourceFromParams(
        params(
          "utm_source=news&utm_medium=email&utm_campaign=launch&utm_term=x&utm_content=y&next=/invite/abc&gclid=1",
        ),
      ),
    ).toEqual({ utm_source: "news", utm_medium: "email", utm_campaign: "launch" });
    expect(signupSourceFromParams(params("utm_source=x"))).toEqual({ utm_source: "x" });
  });

  it("is null when there are none, or only empty ones", () => {
    expect(signupSourceFromParams(params(""))).toBeNull();
    expect(signupSourceFromParams(params("next=/invite/abc&utm_term=x"))).toBeNull();
    expect(signupSourceFromParams(params("utm_source=&utm_medium=%20%20"))).toBeNull();
  });

  it("drops empty values and keeps the rest", () => {
    expect(signupSourceFromParams(params("utm_source=&utm_medium=cpc"))).toEqual({
      utm_medium: "cpc",
    });
  });

  it("keeps a key's first value", () => {
    expect(signupSourceFromParams(params("utm_source=first&utm_source=second"))).toEqual({
      utm_source: "first",
    });
  });

  it("trims, removes control characters and cuts long values by character", () => {
    expect(signupSourceFromParams(params("utm_source=%20a%00b%0A%20"))).toEqual({
      utm_source: "ab",
    });
    const long = "é".repeat(SIGNUP_SOURCE_MAX_LENGTH + 50);
    const kept = signupSourceFromParams(params(`utm_campaign=${encodeURIComponent(long)}`));
    expect(kept?.utm_campaign).toBe("é".repeat(SIGNUP_SOURCE_MAX_LENGTH));
    // A character outside the BMP is never split in half.
    const emoji = "😀".repeat(SIGNUP_SOURCE_MAX_LENGTH + 1);
    const cut = signupSourceFromParams(params(`utm_source=${encodeURIComponent(emoji)}`));
    expect(Array.from(cut?.utm_source ?? "")).toHaveLength(SIGNUP_SOURCE_MAX_LENGTH);
    expect(cut?.utm_source).toBe("😀".repeat(SIGNUP_SOURCE_MAX_LENGTH));
  });
});

describe("cleanSignupSource", () => {
  it("keeps only known keys with string values", () => {
    expect(
      cleanSignupSource({ utm_source: "x", utm_medium: 3, utm_campaign: "", other: "y" }),
    ).toEqual({ utm_source: "x" });
    expect(cleanSignupSource(null)).toBeNull();
    expect(cleanSignupSource("utm_source=x")).toBeNull();
    expect(cleanSignupSource(["x"])).toBeNull();
    expect(cleanSignupSource({})).toBeNull();
  });
});

describe("the cookie", () => {
  const source = { utm_source: "a b&c=d", utm_campaign: "spring; sale" };

  it("round-trips through a Cookie header, plain or percent-encoded", () => {
    const value = signupSourceCookieValue(source);
    expect(value).not.toMatch(/[;,\s"\\]/);
    expect(signupSourceFromCookieHeader(`x=1; ${SIGNUP_SOURCE_COOKIE}=${value}; y=2`)).toEqual(
      source,
    );
    expect(
      signupSourceFromCookieHeader(`${SIGNUP_SOURCE_COOKIE}=${encodeURIComponent(value)}`),
    ).toEqual(source);
  });

  it("is null without the cookie, or with nothing usable in it", () => {
    expect(signupSourceFromCookieHeader(null)).toBeNull();
    expect(signupSourceFromCookieHeader("other=utm_source%3Dx")).toBeNull();
    expect(signupSourceFromCookieHeader(`${SIGNUP_SOURCE_COOKIE}=`)).toBeNull();
    expect(signupSourceFromCookieHeader(`${SIGNUP_SOURCE_COOKIE}=%E0%A4%A`)).toBeNull();
    expect(signupSourceFromCookieHeader(`${SIGNUP_SOURCE_COOKIE}=utm_term%3Dx`)).toBeNull();
  });
});
