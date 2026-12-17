// What the MCP tab shows once a key is made: the server's address and each client's setup, with the
// key filled in. No database or server-only import, so the dialog builds them in the browser from
// the token the action returned, which never goes anywhere else.

type Env = Readonly<Record<string, string | undefined>>;

/** The docs page on connecting clients. */
export const MCP_DOCS = "https://docs.backcasthq.com/how-to/connect-mcp-clients";

/**
 * The MCP server's address: the install's public base URL (BACKCAST_BASE_URL, the shared host even
 * with workspace subdomains on, like the API) and `/mcp`. Null when the base URL isn't set.
 */
export function mcpServerUrl(env: Env = process.env): string | null {
  const base = URL.parse(env.BACKCAST_BASE_URL ?? "");
  return base ? new URL("/mcp", base).toString() : null;
}

export interface McpClientSetup {
  id: "claude-code" | "cursor" | "claude-desktop";
  client: string;
  /** Where it goes, in a sentence. */
  where: string;
  code: string;
}

/** Each client's setup with this server and key. A key holds only [A-Za-z0-9_-]: safe in a shell. */
export function mcpClientSetups(serverUrl: string, token: string): McpClientSetup[] {
  const origin = new URL(serverUrl).origin;
  const json = (value: unknown) => JSON.stringify(value, null, 2);
  return [
    {
      id: "claude-code",
      client: "Claude Code",
      where: "Run this in a terminal.",
      code:
        `claude mcp add --transport http backcast ${serverUrl} \\\n` +
        `  --header "Authorization: Bearer ${token}"`,
    },
    {
      id: "cursor",
      client: "Cursor",
      where: "Add this to ~/.cursor/mcp.json, or to .cursor/mcp.json in one project.",
      code: json({
        mcpServers: {
          backcast: { url: serverUrl, headers: { Authorization: `Bearer ${token}` } },
        },
      }),
    },
    {
      id: "claude-desktop",
      client: "Claude Desktop",
      where:
        "Claude Desktop launches a local command, so it uses the @backcast/mcp bridge: build it " +
        "first (see the docs), put its path in args, and add this to claude_desktop_config.json.",
      code: json({
        mcpServers: {
          backcast: {
            command: "node",
            args: ["/path/to/backcast/packages/mcp/dist/cli.js"],
            env: { BACKCAST_URL: origin, BACKCAST_API_KEY: token },
          },
        },
      }),
    },
  ];
}
