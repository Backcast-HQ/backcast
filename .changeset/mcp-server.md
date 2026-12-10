---
"@backcast/core": minor
"@backcast/semantic": patch
"@backcast/web": minor
---

An MCP server at `/mcp` (ADR 0021). Claude and other MCP clients can read a workspace's brands, metric catalog, custom metrics, custom dimensions, metrics (the same answers as `POST /v1/query`), target pacing, engagements, efforts and sync status, using an existing API key as a Bearer token. Keys keep their scope: a key for one brand reads only that brand, and internal targets reach only keys made to see them. Every tool only reads, keeps working in a read-only workspace, and marks the text in its results as data. The tools' inputs and outputs are Zod schemas in `@backcast/core`. See "Connect Claude and other MCP clients" in the docs.
