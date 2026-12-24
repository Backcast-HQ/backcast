// Skio can't limit a token to reading, so a stored token can cancel, pause and reschedule
// subscriptions. The connector must only ever send queries (ADR 0057): this fails the build if any
// file in the package holds a GraphQL mutation, and checks the client refuses to send one.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isQueryDocument, SITE_QUERY, SUBSCRIPTIONS_QUERY } from "../src/index.ts";

const PACKAGE = fileURLToPath(new URL("..", import.meta.url));
/** A mutation operation as GraphQL writes one: the keyword, a name or none, then `(` or `{`. */
const MUTATION = /\bmutation\s*(?:[A-Za-z_]\w*\s*)?[({]/i;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === "node_modules") return [];
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

describe("the Skio package", () => {
  it("holds no GraphQL mutation in any file", () => {
    const checked = files(PACKAGE);
    expect(checked.length).toBeGreaterThan(5);
    for (const file of checked) {
      expect(MUTATION.test(readFileSync(file, "utf8")), file).toBe(false);
    }
  });

  it("sends only query documents", () => {
    expect(isQueryDocument(SITE_QUERY)).toBe(true);
    expect(isQueryDocument(SUBSCRIPTIONS_QUERY)).toBe(true);
  });

  it("would spot a mutation, however it's written", () => {
    // Spelled in parts, so this file passes the check above.
    const m = "mutation";
    for (const doc of [
      `${m} { cancelSubscription(input: {}) { ok } }`,
      `${m} Cancel($id: uuid!) { cancelSubscription(input: { subscriptionId: $id }) { ok } }`,
      `# a read\n${m} Pause { pauseSubscription(input: {}) { ok } }`,
      `query Q { a } ${m} M { b }`,
    ]) {
      expect(isQueryDocument(doc), doc).toBe(false);
      expect(MUTATION.test(doc), doc).toBe(true);
    }
  });
});
