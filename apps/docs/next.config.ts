import { createMDX } from "fumadocs-mdx/next";
import type { NextConfig } from "next";

// docs.backcasthq.com is plain static files: `next build` writes them to out/.
const config: NextConfig = {
  output: "export",
  reactStrictMode: true,
};

export default createMDX()(config);
