// /mcp (ADR 0021): Streamable HTTP, stateless. The API key is checked before any MCP message is
// read; then a fresh server for that key answers the one request, so any app instance can serve
// any request and nothing is kept between them.
import { createMcpHandler } from "@modelcontextprotocol/server";
import { authenticate, fail, MAX_BODY_BYTES, type QueryApiDeps } from "../query-api.ts";
import { buildMcpServer, type McpDeps } from "./server.ts";

/**
 * The largest request body read, in bytes: the largest query /v1/query takes, and room for the
 * JSON-RPC envelope around it, so query_metrics refuses no query the API accepts.
 */
export const MAX_MCP_BODY_BYTES = MAX_BODY_BYTES + 4_096;

export async function handleMcp(
  request: Request,
  deps: McpDeps & Pick<QueryApiDeps, "system">,
): Promise<Response> {
  const key = await authenticate(request, deps);
  if (key instanceof Response) return key;
  // MCP is off for the workspace (Settings > MCP): every key is turned away here, even one that
  // still works with /v1/query.
  if (!key.mcpEnabled) {
    return fail(
      403,
      "forbidden",
      "MCP is turned off for this workspace. An owner or admin can turn it on in Settings > MCP.",
    );
  }
  const handler = createMcpHandler(() => buildMcpServer(deps, key), {
    // Clients on the 2025 revisions are served too, without sessions; the SDK answers them as a
    // short event stream that ends with the result. 2026-07-28 clients get plain JSON.
    legacy: "stateless",
    maxRequestBodySize: MAX_MCP_BODY_BYTES,
  });
  try {
    const response = await handler.fetch(request);
    // Never cached, and never compressed or buffered on the way, which would hold up a stream.
    response.headers.set("cache-control", "no-store, no-transform");
    return response;
  } finally {
    // Ends the 2026-07-28 leg's per-request instances. A 2025 answer still streaming is unaffected.
    await handler.close();
  }
}
