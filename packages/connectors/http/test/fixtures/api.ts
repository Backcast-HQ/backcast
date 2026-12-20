// A made-up reporting API for the tests, standing in for any JSON API a team might connect. Every
// number is computed from the date, every name is invented, and every address is example.com. It
// answers each pagination mode the connector has, behind a bearer token, Basic auth or a client
// credentials token, so the tests replay its answers instead of reaching the network.
import { addDays, daysBetween } from "@backcast/connectors-sdk";

export const API = "https://api.example.com";
export const AUTH = "https://auth.example.com";
export const TOKEN = "fixture-token-0001";
export const BASIC = { username: "fixture-user", password: "fixture-pass-0002" };
export const CLIENT = { client_id: "fixture-client", client_secret: "fixture-client-secret-0003" };
export const ACCESS = "fixture-access-0004";

const CAMPAIGNS = ["Spring Radio", "Print Insert"] as const;

/** Two records a day: spend with cents, clicks as integers, dated as the mode asks. */
export function records(from: string, to: string, dated: "iso" | "unix" | "day" = "day") {
  const out: Record<string, unknown>[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const n = daysBetween("2026-01-01", d);
    CAMPAIGNS.forEach((name, i) => {
      out.push({
        date:
          dated === "day"
            ? d
            : dated === "iso"
              ? `${d}T12:00:00Z`
              : Math.floor(Date.parse(`${d}T12:00:00Z`) / 1000),
        campaign: { name, id: `cmp-${i + 1}` },
        metrics: { spend: Number(`${10 + (n % 7)}.${i}5`), clicks: 3 * (n % 5) + i },
        tags: ["ignored"],
      });
    });
  }
  return out;
}

const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), {
    ...init,
    headers: { "Content-Type": "application/json", ...(init.headers ?? {}) },
  });

const PAGE = 5;

export interface ApiLog {
  requests: Request[];
}

/** The fake API as an `http` function, recording every request it's sent. */
export function fakeApi(log: ApiLog = { requests: [] }) {
  return async (req: Request): Promise<Response> => {
    log.requests.push(req.clone());
    const url = new URL(req.url);
    if (url.origin === AUTH && url.pathname === "/oauth/token") {
      const form = new URLSearchParams(await req.text());
      const basic = `Basic ${Buffer.from(`${CLIENT.client_id}:${CLIENT.client_secret}`).toString("base64")}`;
      const ok =
        form.get("grant_type") === "client_credentials" &&
        (req.headers.get("authorization") === basic ||
          (form.get("client_id") === CLIENT.client_id &&
            form.get("client_secret") === CLIENT.client_secret));
      return ok
        ? json({ access_token: ACCESS, token_type: "Bearer", expires_in: 3600 })
        : json({ error: "invalid_client" }, { status: 401 });
    }
    if (url.origin !== API) return new Response("not found", { status: 404 });
    const auth = req.headers.get("authorization");
    const basic = `Basic ${Buffer.from(`${BASIC.username}:${BASIC.password}`).toString("base64")}`;
    if (auth !== `Bearer ${TOKEN}` && auth !== basic && auth !== `Bearer ${ACCESS}`) {
      return json({ error: "unauthorized" }, { status: 401 });
    }
    const from = url.searchParams.get("start") ?? "";
    const to = url.searchParams.get("end") ?? "";
    switch (url.pathname) {
      // Page numbers from 1, five records a page, under data.rows.
      case "/v1/daily": {
        const page = Number(url.searchParams.get("page") ?? "1");
        const all = records(from, to);
        return json({ data: { rows: all.slice((page - 1) * PAGE, page * PAGE) } });
      }
      // A cursor in meta.next until the last page.
      case "/v1/cursor": {
        const at = Number(url.searchParams.get("after") ?? "0");
        const all = records(from, to, "iso");
        const next = at + PAGE < all.length ? String(at + PAGE) : null;
        return json({ items: all.slice(at, at + PAGE), meta: { next } });
      }
      // A Link header with rel="next", and the records as the whole body.
      case "/v1/linked": {
        const at = Number(url.searchParams.get("offset") ?? "0");
        const all = records(from, to, "unix");
        const headers: Record<string, string> = {};
        if (at + PAGE < all.length) {
          const next = new URL(url);
          next.searchParams.set("offset", String(at + PAGE));
          headers.Link = `<${next.href}>; rel="next", <${API}/v1/linked>; rel="first"`;
        }
        return json(all.slice(at, at + PAGE), { headers });
      }
      // A POST report: dates and offset in a JSON body.
      case "/v1/report": {
        const body = (await req.json()) as {
          range: { from: string; to: string };
          offset: number;
          limit: number;
        };
        const all = records(body.range.from, body.range.to);
        return json({ results: [{ items: all.slice(body.offset, body.offset + body.limit) }] });
      }
      // One day's totals with no date in them.
      case "/v1/totals": {
        const day = records(from, from);
        const spend = day.reduce((s, r) => s + (r.metrics as { spend: number }).spend, 0);
        return json({ totals: [{ spend: Number(spend.toFixed(2)) }] });
      }
      default:
        return json({ error: "no such report" }, { status: 404 });
    }
  };
}
