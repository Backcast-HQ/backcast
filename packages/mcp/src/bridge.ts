// SPDX-License-Identifier: Apache-2.0
// The stdio bridge (ADR 0021): a local MCP server for desktop clients that launch a command, which
// forwards every tool request to a Backcast host's /mcp with an API key. It holds no tools of its
// own, so it lists and answers exactly what the host does, and can't drift from it.
import { createRequire } from "node:module";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { Server } from "@modelcontextprotocol/server";

/** The package's own version, from src/ and dist/ alike, so it moves with each release. */
export const BRIDGE_VERSION = (
  createRequire(import.meta.url)("../package.json") as { version: string }
).version;

export interface BridgeConfig {
  /** The host's MCP endpoint, such as https://backcast.example.com/mcp. */
  url: URL;
  /** A workspace API key, `bck_<key id>_<secret>`. */
  apiKey: string;
}

/** Why the environment doesn't configure a bridge, in words for a person, or the config. */
export function readConfig(
  env: Record<string, string | undefined>,
): { ok: true; config: BridgeConfig } | { ok: false; error: string } {
  const rawUrl = env.BACKCAST_URL?.trim();
  const apiKey = env.BACKCAST_API_KEY?.trim();
  if (!rawUrl) {
    return {
      ok: false,
      error: "Set BACKCAST_URL to your Backcast host, such as https://backcast.example.com.",
    };
  }
  if (!apiKey) {
    return {
      ok: false,
      error: "Set BACKCAST_API_KEY to an API key from your workspace's API keys page.",
    };
  }
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, error: `BACKCAST_URL isn't a URL: ${rawUrl}` };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return {
      ok: false,
      error: "BACKCAST_URL must start with https:// (or http:// on your own machine).",
    };
  }
  // A key sent in the clear can be read on the way: plain http only to this machine.
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol === "http:" && !local) {
    return { ok: false, error: "BACKCAST_URL must use https:// unless it's on this machine." };
  }
  // The host itself, or its /mcp: either way, the endpoint is /mcp.
  if (url.pathname === "/" || url.pathname === "") url.pathname = "/mcp";
  url.search = "";
  url.hash = "";
  return { ok: true, config: { url, apiKey } };
}

/** Connects to the host's /mcp with the key. Rejects when the host or the key turns it away. */
export async function connectRemote(
  config: BridgeConfig,
  fetch?: typeof globalThis.fetch,
): Promise<Client> {
  const remote = new Client({ name: "backcast-mcp", version: BRIDGE_VERSION });
  await remote.connect(
    new StreamableHTTPClientTransport(config.url, {
      requestInit: { headers: { authorization: `Bearer ${config.apiKey}` } },
      ...(fetch ? { fetch } : {}),
    }),
  );
  return remote;
}

/** A local server that answers tools/list and tools/call from `remote`, with its instructions. */
export function bridgeServer(remote: Client): Server {
  const instructions = remote.getInstructions();
  const server = new Server(
    { name: "backcast", version: BRIDGE_VERSION },
    { capabilities: { tools: {} }, ...(instructions ? { instructions } : {}) },
  );
  // A request the desktop client cancels is cancelled at the host too.
  server.setRequestHandler("tools/list", (request, ctx) =>
    remote.listTools(request.params, { signal: ctx.mcpReq.signal }),
  );
  server.setRequestHandler("tools/call", (request, ctx) =>
    remote.callTool(request.params, { signal: ctx.mcpReq.signal }),
  );
  return server;
}
