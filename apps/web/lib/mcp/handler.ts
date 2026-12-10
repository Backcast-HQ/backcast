// /mcp (ADR 0021): Streamable HTTP, stateless. The API key is checked before any MCP message is
// read; then a fresh server for that key answers the one request, so any app instance can serve
// any request and nothing is kept between them.
import { createMcpHandler } from "@modelcontextprotocol/server";
import { authenticate, type QueryApiDeps } from "../query-api.ts";
import { buildMcpServer, type McpDeps } from "./server.ts";

/** The largest request body read, in bytes: a tool call is well under a kilobyte. */
export const MAX_MCP_BODY_BYTES = 65_536;

export async function handleMcp(
  request: Request,
  deps: McpDeps & Pick<QueryApiDeps, "system">,
): Promise<Response> {
  const key = await authenticate(request, deps);
  if (key instanceof Response) return key;
  const handler = createMcpHandler(() => buildMcpServer(deps, key), {
    // Clients still on the 2025 revisions are served too, without sessions. Every tool answers at
    // once with no messages before its result, so answers are plain JSON, never a stream.
    legacy: "stateless",
    maxRequestBodySize: MAX_MCP_BODY_BYTES,
  });
  try {
    const response = await handler.fetch(request);
    response.headers.set("cache-control", "no-store");
    return response;
  } finally {
    await handler.close();
  }
}
