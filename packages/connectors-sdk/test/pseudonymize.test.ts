// The test context's pseudonymizer (ADR 0034): stable under its fixed key, so recordings keep their
// pseudonyms, and different under another key, as two workspaces are.
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { TEST_PSEUDONYM_KEY, testContext } from "../src/testing/index.ts";

const http = () => Promise.reject(new Error("no network in this test"));
const id = "gid://shopify/Customer/6543210987654";

describe("pseudonymize in a test context", () => {
  it("is the hex HMAC-SHA256 of the value under the fixed test key, every time", () => {
    const ctx = testContext({ config: {}, credentials: {}, http });
    expect(ctx.pseudonymize(id)).toBe(
      createHmac("sha256", TEST_PSEUDONYM_KEY).update(id).digest("hex"),
    );
    expect(ctx.pseudonymize(id)).toMatch(/^[0-9a-f]{64}$/);
    expect(testContext({ config: {}, credentials: {}, http }).pseudonymize(id)).toBe(
      ctx.pseudonymize(id),
    );
    expect(ctx.pseudonymize(`${id}1`)).not.toBe(ctx.pseudonymize(id));
  });

  it("gives another workspace's key a pseudonym with nothing in common", () => {
    const a = testContext({ config: {}, credentials: {}, http });
    const b = testContext({ config: {}, credentials: {}, http, pseudonymKey: "another workspace" });
    expect(b.pseudonymize(id)).not.toBe(a.pseudonymize(id));
  });

  it("keeps the key off the context: not in it, its logs, or the function", () => {
    const ctx = testContext({ config: {}, credentials: {}, http });
    ctx.log("pseudonymized", { customer: ctx.pseudonymize(id) });
    expect(JSON.stringify(ctx)).not.toContain(TEST_PSEUDONYM_KEY);
    expect(JSON.stringify(ctx.logs)).not.toContain(TEST_PSEUDONYM_KEY);
    expect(ctx.pseudonymize.toString()).not.toContain(TEST_PSEUDONYM_KEY);
    expect(Object.keys(ctx.pseudonymize)).toEqual([]);
  });
});
