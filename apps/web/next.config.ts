import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // A self-contained server for the Docker image; tracing from the repo root picks up workspace packages.
  output: "standalone",
  outputFileTracingRoot: fileURLToPath(new URL("../..", import.meta.url)),
  // Workspace packages ship TypeScript source; Next compiles them.
  transpilePackages: ["@backcast/*"],
  // `next dev` would otherwise write an AGENTS.md into the app; the repo's CLAUDE.md covers it.
  agentRules: false,
  // The dev-mode badge sits over the menu and the screenshots UI PRs carry.
  devIndicators: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
