---
"@backcast/db": minor
"@backcast/web": minor
---

Settings > MCP turns the MCP server on and off for a workspace. Turning it on asks what the key reads (all brands or one) and makes a dedicated read-only MCP key, shown once with the server URL and copy-ready setup for Claude Code, Cursor and Claude Desktop. **Make a new key** replaces it; **Turn off** revokes it, and `/mcp` then answers 403 to every key of the workspace, though the same keys keep working with `/v1/query`. Migration 0081 adds `workspaces.mcp_enabled` (off for new workspaces, on for existing ones with a live API key, so nothing that works today stops) and `api_keys.purpose`.
