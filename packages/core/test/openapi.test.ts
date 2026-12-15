// docs/openapi.json is generated from the schemas: this fails when someone changes a schema and
// forgets `pnpm openapi`, and checks the document says what the route does.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { openApiDocument } from "../src/openapi.ts";

const committed = () =>
  JSON.parse(
    readFileSync(new URL("../../../docs/openapi.json", import.meta.url), "utf8"),
  ) as unknown;

describe("OpenAPI document", () => {
  it("matches docs/openapi.json (run `pnpm openapi` after changing a schema)", () => {
    expect(committed()).toEqual(openApiDocument());
  });

  it("describes POST /v1/query with its schemas, errors and bearer keys", () => {
    const doc = openApiDocument() as {
      openapi: string;
      paths: Record<string, Record<string, { responses: Record<string, unknown> }>>;
      components: { schemas: Record<string, Record<string, unknown>> };
    };
    expect(doc.openapi).toBe("3.1.0");
    const post = doc.paths["/v1/query"]?.post;
    expect(Object.keys(post?.responses ?? {}).sort()).toEqual([
      "200",
      "400",
      "401",
      "403",
      "404",
      "413",
      "415",
      "500",
    ]);
    const { schemas } = doc.components;
    expect(Object.keys(schemas).sort()).toEqual([
      "ApiError",
      "CustomMetricSources",
      "MetricNode",
      "QueryBlend",
      "QueryCustomMetric",
      "QueryRequest",
      "QueryResponse",
      "QueryRow",
      "QuerySource",
      "QueryWarning",
    ]);
    expect(schemas.QueryRequest?.required).toEqual([
      "brand_id",
      "metrics",
      "from",
      "to",
      "granularity",
    ]);
    expect(schemas.QueryRequest?.additionalProperties).toBe(false);
    const props = schemas.QueryRequest?.properties as Record<string, Record<string, unknown>>;
    expect(props.metrics?.uniqueItems).toBe(true);
    // Optional fields stay optional, as the server accepts them.
    expect(schemas.QueryRequest?.required).not.toContain("revenue_scope");
    // Responses are open: /v1 adds fields and warning codes without breaking brands.
    for (const id of [
      "QueryResponse",
      "QueryRow",
      "QuerySource",
      "QueryWarning",
      "CustomMetricSources",
      "ApiError",
    ]) {
      expect(JSON.stringify(schemas[id]), id).not.toContain('"additionalProperties":false');
    }
    expect(schemas.QueryWarning).toHaveProperty("anyOf");
    // Rows are shared by reference, not copied into the response.
    expect(JSON.stringify(schemas.QueryResponse)).toContain("#/components/schemas/QueryRow");
    expect(JSON.stringify(schemas.QueryResponse)).toContain(
      "#/components/schemas/CustomMetricSources",
    );
    // A custom metric summed over sheets is a warning code of its own.
    expect(JSON.stringify(schemas.QueryWarning)).toContain("custom_metric_mixed_sources");
    for (const schema of Object.values(schemas)) {
      expect(schema).not.toHaveProperty("$schema");
      expect(schema).not.toHaveProperty("$id");
    }
  });
});
