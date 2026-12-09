import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const appDir = fileURLToPath(new URL(".", import.meta.url));
// Kept exactly as it was before BACKCAST_TRACING_ROOT existed, trailing slash included: Next writes
// the root into the build output, and a build without the variable must not change by a byte.
const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

/**
 * The folder Next traces the standalone server's files from. By default it's the repo root, so the
 * trace picks up the workspace packages. A host workspace (Backcast Cloud) that builds this repo as a
 * submodule sets BACKCAST_TRACING_ROOT at build time to its own root, where its node_modules and
 * plugins live. An absolute value is used as is; a relative one is resolved against apps/web, the
 * folder holding this file, not the shell's working directory.
 */
export function tracingRoot(value: string | undefined, dir?: string): string {
  const set = value?.trim();
  if (!set) return dir === undefined ? repoRoot : resolve(dir, "../..");
  return resolve(dir ?? appDir, set);
}

const nextConfig: NextConfig = {
  // A self-contained server for the Docker image; tracing from the repo root picks up workspace packages.
  output: "standalone",
  outputFileTracingRoot: tracingRoot(process.env.BACKCAST_TRACING_ROOT),
  // Workspace packages ship TypeScript source; Next compiles them.
  transpilePackages: ["@backcast/*"],
  // `next dev` would otherwise write an AGENTS.md into the app; the repo's AGENTS.md covers it.
  agentRules: false,
  // The dev-mode badge sits over the menu and the screenshots UI PRs carry.
  devIndicators: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
