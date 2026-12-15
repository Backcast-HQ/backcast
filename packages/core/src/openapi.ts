// The OpenAPI 3.1 document for the public API, generated from the Zod schemas in this package,
// which are the contract. docs/openapi.json is this document, written by `pnpm openapi`; a test
// fails when the two drift apart.
import { z } from "zod";
import { MetricNode } from "./custom-metrics.ts";
import {
  ApiError,
  CustomMetricSources,
  EARLIEST_QUERY_DAY,
  MAX_QUERY_DAYS,
  QueryBlend,
  QueryCustomMetric,
  QueryRequest,
  QueryResponse,
  QueryRow,
  QuerySource,
  QueryWarning,
} from "./query.ts";

type Json = { [key: string]: unknown };

const RESPONSES = {
  QueryResponse,
  QueryRow,
  QueryWarning,
  CustomMetricSources,
  QuerySource,
  QueryBlend,
  QueryCustomMetric,
  // Recursive: a step holds other steps.
  MetricNode,
  ApiError,
} as const;

function generate(
  components: Record<string, z.ZodType>,
  io: "input" | "output",
): Record<string, Json> {
  const registry = z.registry<{ id: string }>();
  for (const [id, schema] of Object.entries(components)) registry.add(schema, { id });
  const { schemas } = z.toJSONSchema(registry, {
    target: "draft-2020-12",
    io,
    uri: (id) => `#/components/schemas/${id}`,
  }) as { schemas: Record<string, Json> };
  // Components carry no $schema or $id of their own inside an OpenAPI document.
  return Object.fromEntries(
    Object.entries(schemas).map(([id, { $schema: _s, $id: _i, ...rest }]) => [id, rest]),
  );
}

/** Drops every `additionalProperties: false`: /v1 grows by adding fields, so brands must allow them. */
function open(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(open);
  if (node === null || typeof node !== "object") return node;
  return Object.fromEntries(
    Object.entries(node)
      .filter(([key, value]) => !(key === "additionalProperties" && value === false))
      .map(([key, value]) => [key, open(value)]),
  );
}

function schemas(): Record<string, Json> {
  // The request as the server accepts it (input), closed: unknown fields are refused.
  const request = generate({ QueryRequest }, "input");
  const metrics = (request.QueryRequest?.properties as Record<string, Json>).metrics as Json;
  metrics.uniqueItems = true;
  request.QueryRequest = {
    ...request.QueryRequest,
    description: `Also refused: \`from\` after \`to\`, \`from\` before ${EARLIEST_QUERY_DAY}, and more than ${MAX_QUERY_DAYS} days.`,
  };
  // Responses as the server sends them (output), open, so additions don't break brands.
  const responses = open(generate(RESPONSES, "output")) as Record<string, Json>;
  const warning = responses.QueryWarning as { oneOf: Json[] };
  responses.QueryWarning = {
    description:
      "Something about the answer worth knowing. New codes may be added: ignore codes you don't know.",
    anyOf: [
      ...warning.oneOf,
      { type: "object", properties: { code: { type: "string" } }, required: ["code"] },
    ],
  };
  return { ...request, ...responses };
}

const error = (description: string) => ({
  description,
  content: { "application/json": { schema: { $ref: "#/components/schemas/ApiError" } } },
});

/** The API's version, not a package's: it moves only when /v1 gains something. */
export const API_VERSION = "1.0.0";

export function openApiDocument(): Json {
  return {
    openapi: "3.1.0",
    info: {
      title: "Backcast API",
      version: API_VERSION,
      description:
        "Catalog metrics for a brand, from Backcast's warehouse. `/v1` only gets additive changes.",
      license: { name: "AGPL-3.0-only", identifier: "AGPL-3.0-only" },
    },
    servers: [{ url: "/", description: "Your Backcast host" }],
    security: [{ apiKey: [] }],
    paths: {
      "/v1/query": {
        post: {
          operationId: "query",
          summary: "Query metrics for one brand",
          requestBody: {
            required: true,
            content: {
              "application/json": { schema: { $ref: "#/components/schemas/QueryRequest" } },
            },
          },
          responses: {
            "200": {
              description: "The answer.",
              content: {
                "application/json": { schema: { $ref: "#/components/schemas/QueryResponse" } },
              },
            },
            "400": error("The body isn't JSON, fails the schema, or names an unknown metric."),
            "401": error("No key, or the key is unknown, revoked, or its brand is archived."),
            "403": error("A brand-scoped key named another brand."),
            "404": error("The brand isn't in the key's workspace."),
            "413": error("The body is over 16 KB."),
            "415": error("The body isn't application/json."),
            "500": error("Something unexpected."),
          },
        },
      },
    },
    components: {
      securitySchemes: {
        apiKey: {
          type: "http",
          scheme: "bearer",
          description: "An API key, `bck_<key id>_<secret>`.",
        },
      },
      schemas: schemas(),
    },
  };
}
