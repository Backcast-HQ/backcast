import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { DOCS_SHOT_DIR, docsShotFiles } from "./docs-shots.ts";

// After a fresh `e2e:docs` run, keeps only the docs screenshots that really changed: a file whose
// pixels differ from the committed one by no more than the tolerance is put back as committed, so
// a shade's difference in an anti-aliased edge never makes a refresh PR, while a changed number or
// label does. The Docs screenshots workflow (.github/workflows/docs-screenshots.yml) runs it:
//   tsx apps/web/e2e/docs-shots-diff.ts          puts back what's within the tolerance of HEAD
//   tsx apps/web/e2e/docs-shots-diff.ts <ref>    only says whether any differs from <ref> beyond it

/** A pixel counts as changed when its channels differ by more than this in all (0 to 1020). */
export const PIXEL_THRESHOLD = 48;
/**
 * A picture counts as changed when more than this many of its pixels did: well under a digit of
 * text, since the same screen rendered twice on the same runner is the same to the byte.
 */
export const TOLERANCE = 25;

/** How many pixels changed between two PNGs: all of them when their sizes differ. */
export async function changedPixels(a: Buffer, b: Buffer): Promise<number> {
  const [x, y] = await Promise.all(
    [a, b].map((png) => sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })),
  );
  if (!x || !y || x.info.width !== y.info.width || x.info.height !== y.info.height) {
    return (
      Math.max(x?.info.width ?? 0, y?.info.width ?? 0) *
      Math.max(x?.info.height ?? 0, y?.info.height ?? 0)
    );
  }
  let changed = 0;
  for (let i = 0; i < x.data.length; i += 4) {
    let delta = 0;
    for (let c = 0; c < 4; c++) delta += Math.abs((x.data[i + c] ?? 0) - (y.data[i + c] ?? 0));
    if (delta > PIXEL_THRESHOLD) changed++;
  }
  return changed;
}

/**
 * Which files changed beyond the tolerance. `read` gives a file as it is now, `committed` as it
 * was committed (null when it's new).
 */
export async function changedFiles(
  files: readonly string[],
  read: (file: string) => Buffer,
  committed: (file: string) => Buffer | null,
): Promise<string[]> {
  const changed: string[] = [];
  for (const file of files) {
    const before = committed(file);
    if (before === null || (await changedPixels(read(file), before)) > TOLERANCE)
      changed.push(file);
  }
  return changed;
}

async function main(): Promise<void> {
  const against = process.argv[2] ?? "HEAD";
  const files = docsShotFiles();
  const missing = files.filter((f) => !existsSync(join(DOCS_SHOT_DIR, f)));
  if (missing.length > 0) throw new Error(`the run didn't save ${missing.join(", ")}`);
  // Git runs in the folder itself, with paths relative to it, so a symlinked checkout reads right.
  const git = (args: string[]) =>
    execFileSync("git", args, {
      cwd: DOCS_SHOT_DIR,
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
  const changed = await changedFiles(
    files,
    (file) => readFileSync(join(DOCS_SHOT_DIR, file)),
    (file) => {
      try {
        return git(["show", `${against}:./${file}`]);
      } catch {
        return null;
      }
    },
  );
  if (against === "HEAD") {
    // Every file not changed is committed already (a new one counts as changed): put it back.
    const unchanged = files.filter((f) => !changed.includes(f));
    if (unchanged.length > 0) git(["checkout", "HEAD", "--", ...unchanged]);
  }
  console.log(
    changed.length === 0
      ? `No docs screenshot differs from ${against} beyond the tolerance.`
      : `Differ from ${against} beyond the tolerance:\n${changed.map((f) => `  ${f}`).join("\n")}`,
  );
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed.length}\n`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
