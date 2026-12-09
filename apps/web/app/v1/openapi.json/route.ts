// GET /v1/openapi.json: the API's OpenAPI document, public, so tools can read it without a key.
import { openApiDocument } from "@backcast/core";

export const dynamic = "force-static";

export function GET(): Response {
  // Static and credential-free: any origin may read it (Swagger UI, Redoc, editors).
  return Response.json(openApiDocument(), {
    headers: {
      "access-control-allow-origin": "*",
      "cache-control": "public, max-age=3600",
    },
  });
}
