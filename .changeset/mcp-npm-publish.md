---
"@backcast/mcp": minor
"@backcast/web": patch
---

`@backcast/mcp` is no longer private: the Release workflow publishes it to npm at each release's version, with npm trusted publishing and provenance, once the maintainer's one-time setup is done (CONTRIBUTING.md, "Publishing to npm"). Its README covers Claude Desktop, Claude Code and Cursor with `npx -y @backcast/mcp`, and its package.json names the repository and docs. Settings > MCP keeps pointing Claude Desktop at a local build of the bridge until the package is on npm; switching it to `npx -y @backcast/mcp` is one flag (`BRIDGE_ON_NPM` in `apps/web/lib/mcp-setup.ts`), turned on with the docs once the first version is published.
