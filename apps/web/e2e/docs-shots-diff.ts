import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { DOCS_SHOT_DIR, docsShotFiles } from "./docs-shots.ts";

// After a fresh `e2e:docs` run, keeps only the docs screenshots that really changed: a file whose
// pixels differ from the committed one by no more than the tolerance is put back as committed, so
// a re-quantized palette or a nudged anti-aliased edge never makes a refresh PR. The Docs
// screenshots workflow (.github/workflows/docs-screenshots.yml) runs it, then opens a PR when any
// file is still changed.

/** A pixel counts as changed when its channels differ by more than this in all (0 to 1020). */
export const PIXEL_THRESHOLD = 48;
/** A picture counts as changed when more than this share of its pixels did. */
export const TOLERANCE = 0.002;

/** The share of pixels that changed between two PNGs: 1 when their sizes differ. */
export async function changedShare(a: Buffer, b: Buffer): Promise<number> {
  const [x, y] = await Promise.all(
    [a, b].map((png) => sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })),
  );
  if (!x || !y || x.info.width !== y.info.width || x.info.height !== y.info.height) return 1;
  let changed = 0;
  for (let i = 0; i < x.data.length; i += 4) {
    let delta = 0;
    for (let c = 0; c < 4; c++) delta += Math.abs((x.data[i + c] ?? 0) - (y.data[i + c] ?? 0));
    if (delta > PIXEL_THRESHOLD) changed++;
  }
  return changed / (x.info.width * x.info.height);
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
    if (before === null || (await changedShare(read(file), before)) > TOLERANCE) changed.push(file);
  }
  return changed;
}

async function main(): Promise<void> {
  const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
  const path = (file: string) => relative(root, join(DOCS_SHOT_DIR, file));
  const files = docsShotFiles();
  const missing = files.filter((f) => !existsSync(join(DOCS_SHOT_DIR, f)));
  if (missing.length > 0) throw new Error(`the run didn't save ${missing.join(", ")}`);
  const changed = await changedFiles(
    files,
    (file) => readFileSync(join(DOCS_SHOT_DIR, file)),
    (file) => {
      try {
        return execFileSync("git", ["show", `HEAD:${path(file)}`], {
          cwd: root,
          maxBuffer: 64 * 1024 * 1024,
          stdio: ["ignore", "pipe", "ignore"],
        });
      } catch {
        return null;
      }
    },
  );
  // Every file not changed is committed already (a new one counts as changed): put it back.
  const unchanged = files.filter((f) => !changed.includes(f));
  if (unchanged.length > 0) {
    execFileSync("git", ["checkout", "HEAD", "--", ...unchanged.map(path)], { cwd: root });
  }
  console.log(
    changed.length === 0
      ? "No docs screenshot changed beyond the tolerance."
      : `Changed beyond the tolerance:\n${changed.map((f) => `  ${f}`).join("\n")}`,
  );
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed.length}\n`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
