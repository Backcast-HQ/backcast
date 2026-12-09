import { describe, expect, it } from "vitest";
import { clientAddress, trustedProxyHops } from "../lib/client-address.ts";

describe("clientAddress", () => {
  it("ignores X-Forwarded-For unless proxies are trusted", () => {
    expect(clientAddress("203.0.113.9", 0)).toBeNull();
    expect(clientAddress(null, 1)).toBeNull();
  });

  it("takes the entry the first trusted proxy appended, not what the client sent", () => {
    // Behind Caddy alone: the client forged the first entry, Caddy appended the real one.
    expect(clientAddress("198.51.100.1, 203.0.113.9", 1)).toBe("203.0.113.9");
    // Behind a CDN and Caddy: the CDN appended the client, Caddy appended the CDN.
    expect(clientAddress("198.51.100.1, 203.0.113.9, 192.0.2.7", 2)).toBe("203.0.113.9");
  });

  it("gives null when there are fewer entries than trusted proxies", () => {
    expect(clientAddress("203.0.113.9", 2)).toBeNull();
  });
});

describe("trustedProxyHops", () => {
  it("reads a positive whole number, and anything else as none", () => {
    expect(trustedProxyHops("1")).toBe(1);
    expect(trustedProxyHops("2")).toBe(2);
    expect(trustedProxyHops(undefined)).toBe(0);
    expect(trustedProxyHops("")).toBe(0);
    expect(trustedProxyHops("yes")).toBe(0);
    expect(trustedProxyHops("-1")).toBe(0);
    expect(trustedProxyHops("1.5")).toBe(0);
  });
});
