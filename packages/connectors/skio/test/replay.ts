// Replays the hand-built Skio fixtures as Skio's GraphQL endpoint would answer them: the token in
// `Authorization: API <token>`, errors with HTTP 200 as Skio sends them, and `Subscriptions`
// filtered by the `where` variable (Hasura-style operators, any-of on a list relationship), sorted
// by id and cut at `limit`. It refuses anything that isn't a query, and a query deeper than Skio's
// four levels or wider than its 100 fields. One fixture answers every window a sync plans.

export interface SkioFixtures {
  token: string;
  site: Record<string, unknown>;
  products: Record<string, unknown>[];
  subscriptions: Record<string, unknown>[];
}

export interface Seen {
  operation: string;
  query: string;
  variables: Record<string, unknown>;
}

type Where = Record<string, unknown>;
const OPERATORS = new Set(["_eq", "_neq", "_gt", "_gte", "_lt", "_lte", "_in", "_nin", "_is_null"]);

/** Timestamps compare as instants, anything else as text or numbers. */
function compare(a: unknown, b: unknown): number {
  if (typeof a === "string" && typeof b === "string") {
    const [x, y] = [Date.parse(a), Date.parse(b)];
    if (a.includes("T") && b.includes("T") && Number.isFinite(x) && Number.isFinite(y)) {
      return x - y;
    }
    return a < b ? -1 : a > b ? 1 : 0;
  }
  return Number(a) - Number(b);
}

function comparison(value: unknown, ops: Where): boolean {
  for (const [op, arg] of Object.entries(ops)) {
    const missing = value === null || value === undefined;
    if (op === "_is_null") {
      if (missing !== arg) return false;
      continue;
    }
    if (op === "_in" || op === "_nin") {
      const hit = (arg as unknown[]).some((x) => compare(value, x) === 0);
      if (hit !== (op === "_in")) return false;
      continue;
    }
    if (missing) return false;
    const c = compare(value, arg);
    const ok =
      op === "_eq"
        ? c === 0
        : op === "_neq"
          ? c !== 0
          : op === "_gt"
            ? c > 0
            : op === "_gte"
              ? c >= 0
              : op === "_lt"
                ? c < 0
                : c <= 0;
    if (!ok) return false;
  }
  return true;
}

/** Whether `item` matches a `*_bool_exp`. */
export function matches(item: Record<string, unknown>, where: Where): boolean {
  for (const [key, arg] of Object.entries(where)) {
    if (key === "_and" && !(arg as Where[]).every((w) => matches(item, w))) return false;
    if (key === "_or" && !(arg as Where[]).some((w) => matches(item, w))) return false;
    if (key === "_not" && matches(item, arg as Where)) return false;
    if (key.startsWith("_")) continue;
    const exp = arg as Where;
    const value = item[key];
    if (Object.keys(exp).every((k) => OPERATORS.has(k))) {
      if (!comparison(value, exp)) return false;
    } else if (Array.isArray(value)) {
      if (!value.some((v) => matches(v as Record<string, unknown>, exp))) return false;
    } else if (!value || !matches(value as Record<string, unknown>, exp)) {
      return false;
    }
  }
  return true;
}

/** The deepest selection and the fields selected, outside arguments, as Skio counts them. */
export function shape(query: string): { depth: number; fields: number } {
  let parens = 0;
  let braces = 0;
  let depth = 0;
  let fields = 0;
  for (const token of query.replace(/#[^\n]*/g, "").match(/[A-Za-z_]\w*|[{}()]/g) ?? []) {
    if (token === "(") parens += 1;
    else if (token === ")") parens -= 1;
    else if (parens > 0) continue;
    else if (token === "{") depth = Math.max(depth, ++braces - 1);
    else if (token === "}") braces -= 1;
    else if (braces > 0) fields += 1;
  }
  return { depth, fields };
}

const error = (message: string, code: string) =>
  Response.json({ errors: [{ message, extensions: { path: "$", code } }] });

export function replaySkio(
  fixtures: SkioFixtures,
  seen: Seen[] = [],
): (req: Request) => Promise<Response> {
  return async (req) => {
    if (req.method !== "POST" || new URL(req.url).pathname !== "/v1/graphql") {
      return new Response("Not found", { status: 404 });
    }
    if (req.headers.get("Authorization") !== `API ${fixtures.token}`) {
      return error("Authentication hook unauthorized this request", "access-denied");
    }
    const { query, variables = {} } = (await req.json()) as {
      query: string;
      variables?: Record<string, unknown>;
    };
    const operation = /^\s*(\w+)\s+(\w+)/.exec(query.replace(/#[^\n]*/g, ""));
    seen.push({ operation: operation?.[2] ?? "", query, variables });
    if (operation?.[1] !== "query") return error("not a query", "validation-failed");
    const { depth, fields } = shape(query);
    if (depth > 4) return error("operation depth limit exceeded", "depth-limit-exceeded");
    if (fields > 100) return error("too many fields", "validation-failed");

    if (operation[2] === "SkioSite") {
      const holder = { Site: fixtures.site };
      return Response.json({
        data: {
          Subscriptions: fixtures.subscriptions.length > 0 ? [holder] : [],
          Products: fixtures.products.length > 0 ? [holder] : [],
        },
      });
    }
    if (operation[2] === "SkioSubscriptions") {
      const where = (variables.where ?? {}) as Where;
      const limit = Number(variables.limit ?? 100);
      const rows = fixtures.subscriptions
        .filter((s) => matches(s, where))
        .sort((a, b) => compare(a.id, b.id))
        .slice(0, limit);
      return Response.json({ data: { Subscriptions: rows } });
    }
    return error(`field '${operation[2]}' not found`, "validation-failed");
  };
}
