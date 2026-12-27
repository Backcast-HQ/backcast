import { createLogger } from "@backcast/core";
import { describe, expect, it } from "vitest";
import { warnDataKeysOffMasterKey } from "../src/master-key-check.ts";

function capture() {
  const lines: { level: string; msg: string; masterKeys?: unknown }[] = [];
  const log = createLogger({ level: "info", write: (line) => lines.push(JSON.parse(line)) });
  return { lines, log };
}

describe("warnDataKeysOffMasterKey", () => {
  it("warns with each earlier master key's id and count", async () => {
    const { lines, log } = capture();
    const off = [{ masterKeyId: "env:0123456789abcdef", count: 3 }];
    await warnDataKeysOffMasterKey({
      system: { dataKeysOffMasterKey: () => Promise.resolve(off) },
      currentId: "env:fedcba9876543210",
      log,
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ level: "warn", masterKeys: off });
    expect(lines[0]?.msg).toContain("backcast rewrap-keys");
  });

  it("says nothing when every data key is on the current master key", async () => {
    const { lines, log } = capture();
    await warnDataKeysOffMasterKey({
      system: { dataKeysOffMasterKey: () => Promise.resolve([]) },
      currentId: "env:fedcba9876543210",
      log,
    });
    expect(lines).toEqual([]);
  });

  it("never fails the start when the check can't run", async () => {
    const { lines, log } = capture();
    await warnDataKeysOffMasterKey({
      system: { dataKeysOffMasterKey: () => Promise.reject(new Error("connection refused")) },
      currentId: "env:fedcba9876543210",
      log,
    });
    expect(lines[0]).toMatchObject({ level: "warn" });
  });
});
