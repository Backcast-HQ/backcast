# @backcast/mcp

A local MCP server for desktop clients that launch a command, such as Claude Desktop. It forwards
every request to your Backcast host's MCP server at `/mcp`, with a workspace API key. It holds no
tools of its own: it lists and answers exactly what your host does.

Not published to npm yet. Until it is, build it from the Backcast repository:

```sh
pnpm install
pnpm --filter @backcast/mcp build
# then run: node packages/mcp/dist/cli.js
```

## Configure

| Variable           | What it is                                                                        |
| ------------------ | --------------------------------------------------------------------------------- |
| `BACKCAST_URL`     | Your Backcast host, such as `https://backcast.example.com`. `https` unless local. |
| `BACKCAST_API_KEY` | An API key from your workspace's **API keys** page: `bck_<key id>_<secret>`.      |

The key decides what the assistant can read: all brands or one, and shared targets only or
internal ones too.

In Claude Desktop's `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "backcast": {
      "command": "node",
      "args": ["/path/to/backcast/packages/mcp/dist/cli.js"],
      "env": {
        "BACKCAST_URL": "https://backcast.example.com",
        "BACKCAST_API_KEY": "bck_<key id>_<secret>"
      }
    }
  }
}
```

It checks the key when it starts, and exits with a message on stderr if the host turns it away.

## License

Apache-2.0. See [LICENSE](LICENSE).
