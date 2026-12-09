import { createMDX } from "fumadocs-mdx/next";
import type { NextConfig } from "next";

// docs.backcasthq.com is plain static files: `next build` writes them to out/.
const config: NextConfig = {
  output: "export",
  reactStrictMode: true,
  // `next dev` would otherwise write an AGENTS.md into the app; the repo's AGENTS.md covers it.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default createMDX()(config);
