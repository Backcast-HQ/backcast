import { describe, expect, it } from "vitest";
import { addedConnections, addedConnectionsPath, addedMessage } from "../lib/added-connections.ts";

const A = "6f1d6a8e-0000-4000-8000-00000000000a";
const B = "6f1d6a8e-0000-4000-8000-00000000000b";
const C = "6f1d6a8e-0000-4000-8000-00000000000c";
const PATH = "/w/acme/b/1/connections";

describe("addedConnectionsPath", () => {
  it("names each connection an add made, so the list can show them", () => {
    expect(addedConnectionsPath(PATH, [A])).toBe(`${PATH}?added=${A}`);
    expect(addedConnectionsPath(PATH, [A, B])).toBe(`${PATH}?added=${A},${B}`);
  });

  it("is the bare page when nothing was added", () => {
    expect(addedConnectionsPath(PATH, [])).toBe(PATH);
  });
});

describe("addedConnections", () => {
  const listed = [{ id: A }, { id: B }, { id: C }];

  it("picks the named connections in the list's order, not the parameter's", () => {
    expect(addedConnections(`${C},${A}`, listed)).toEqual([{ id: A }, { id: C }]);
  });

  it("ignores ids that aren't listed: removed, another brand's, or made up", () => {
    expect(addedConnections(`nope,${B},`, listed)).toEqual([{ id: B }]);
    expect(addedConnections("nope", listed)).toEqual([]);
  });

  it("reads nothing from a missing or empty parameter, and a repeated one by its first", () => {
    expect(addedConnections(undefined, listed)).toEqual([]);
    expect(addedConnections("", listed)).toEqual([]);
    expect(addedConnections([A, B], listed)).toEqual([{ id: A }]);
  });
});

describe("addedMessage", () => {
  it("names what was connected, and where to find it", () => {
    expect(addedMessage(["Tea House"])).toBe("Connected Tea House. It's marked New in the list.");
    expect(addedMessage(["Tea House", "Bakery"])).toBe(
      "Connected 2 accounts: Tea House and Bakery. They're marked New in the list.",
    );
  });

  it("gives only the count for a long list", () => {
    expect(addedMessage(["A", "B", "C", "D"])).toBe(
      "Connected 4 accounts. They're marked New in the list.",
    );
  });

  it("says nothing when nothing was connected", () => {
    expect(addedMessage([])).toBe("");
  });
});
