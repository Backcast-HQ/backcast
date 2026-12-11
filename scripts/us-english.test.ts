// scripts/us-english.mjs: fails on British spellings, passes US English, and lets a platform's own
// word through when the line says so.
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const script = join(import.meta.dirname, "us-english.mjs");

function check(text: string): { ok: boolean; output: string } {
  const file = join(mkdtempSync(join(tmpdir(), "us-english-")), "page.mdx");
  writeFileSync(file, text);
  try {
    return { ok: true, output: execFileSync("node", [script, file], { encoding: "utf8" }) };
  } catch (error) {
    const { stdout } = error as { stdout: string };
    return { ok: false, output: stdout };
  }
}

describe("us-english", () => {
  it("fails on British spellings, naming each", () => {
    const { ok, output } = check(
      "Organise your colours.\nThe behaviour was cancelled and summarised.\n",
    );
    expect(ok).toBe(false);
    for (const word of ["Organise", "colours", "behaviour", "cancelled", "summarised"]) {
      expect(output).toContain(`"${word}"`);
    }
    expect(output).toContain("page.mdx:2:5:");
  });

  it("passes US English, and nouns spelled the same in both", () => {
    expect(check("Organize your colors. The analysis gives emphasis to behavior.\n").ok).toBe(true);
  });

  it("catches the verb emphasise and a word before brackets", () => {
    expect(check("It emphasises the colour(s).\n").output).toContain('"emphasises"');
    expect(check("It emphasises the colour(s).\n").output).toContain('"colour"');
  });

  it("lets a line marked us-english-ignore, or GitHub's cancelled(), through", () => {
    const text = 'conclusion: "cancelled" // us-english-ignore\nif: !cancelled()\n';
    expect(check(text).ok).toBe(true);
  });
});
