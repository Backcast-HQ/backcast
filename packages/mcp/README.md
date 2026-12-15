# @backcast/mcp

A local MCP server for clients that launch a command, such as Claude Desktop. It forwards every
request to your [Backcast](https://github.com/Backcast-HQ/backcast) host's MCP server at `/mcp`,
with a workspace API key. It holds no tools of its own: it lists and answers exactly what your
host does, and every tool only reads.

Needs Node.js 22 or later.

## Configure

| Variable           | What it is                                                                        |
| ------------------ | --------------------------------------------------------------------------------- |
| `BACKCAST_URL`     | Your Backcast host, such as `https://backcast.example.com`. `https` unless local. |
| `BACKCAST_API_KEY` | An API key from your workspace: `bck_<key id>_<secret>`.                          |

An owner or admin turns MCP on under **Settings > MCP**, which makes a key for it and shows each
setup below with your host and key filled in. The key decides what the assistant can read: all
brands or one, and shared targets only or internal ones too.

It checks the key when it starts, and exits with a message on stderr if the host turns it away.

## Claude Desktop

In `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "backcast": {
      "command": "npx",
      "args": ["-y", "@backcast/mcp"],
      "env": {
        "BACKCAST_URL": "https://backcast.example.com",
        "BACKCAST_API_KEY": "bck_<key id>_<secret>"
      }
    }
  }
}
```

## Claude Code

Claude Code can connect to your host's `/mcp` directly, with no local command:

```sh
claude mcp add --transport http backcast https://backcast.example.com/mcp \
  --header "Authorization: Bearer bck_<key id>_<secret>"
```

Or through this bridge:

```sh
claude mcp add backcast \
  --env BACKCAST_URL=https://backcast.example.com \
  --env BACKCAST_API_KEY=bck_<key id>_<secret> \
  -- npx -y @backcast/mcp
```

## Cursor

Cursor can also connect directly. In `~/.cursor/mcp.json`, or `.cursor/mcp.json` in one project:

```json
{
  "mcpServers": {
    "backcast": {
      "url": "https://backcast.example.com/mcp",
      "headers": { "Authorization": "Bearer bck_<key id>_<secret>" }
    }
  }
}
```

Or through this bridge:

```json
{
  "mcpServers": {
    "backcast": {
      "command": "npx",
      "args": ["-y", "@backcast/mcp"],
      "env": {
        "BACKCAST_URL": "https://backcast.example.com",
        "BACKCAST_API_KEY": "bck_<key id>_<secret>"
      }
    }
  }
}
```

## From the repository

To run it from a checkout of Backcast instead of npm:

```sh
pnpm install
pnpm --filter @backcast/mcp build
```

Then use `"command": "node"` with `"args": ["/path/to/backcast/packages/mcp/dist/cli.js"]` in
place of `npx` in the setups above.

More in the docs: [Connect Claude and other MCP clients](https://docs.backcasthq.com/how-to/connect-mcp-clients).

## License

Apache-2.0. See [LICENSE](LICENSE).
