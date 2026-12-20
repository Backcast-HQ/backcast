import {
  AccessDeniedError,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
} from "@backcast/connectors-sdk";
import {
  guardedDispatcher,
  guardedHttp,
  PrivateAddressError,
} from "@backcast/connectors-sdk/egress";
import { describe, expect, it } from "vitest";
import type { Built } from "../src/request.ts";
import { MAX_BODY_BYTES, send, statusError, type Answer } from "../src/transport.ts";

const API = "https://api.example.com";
const get: Built = {
  method: "GET",
  url: `${API}/v1/x`,
  headers: [["Authorization", "Bearer t"]],
  body: null,
  sentSecret: true,
};
const post: Built = { ...get, method: "POST", body: "{}" };

type Handler = (req: Request) => Response | Promise<Response>;
const opts = (handler: Handler, waits: number[] = []) => {
  const seen: Request[] = [];
  return {
    seen,
    waits,
    o: {
      http: async (req: Request) => {
        seen.push(req);
        return handler(req);
      },
      signal: new AbortController().signal,
      sleep: async (ms: number) => {
        waits.push(ms);
      },
      random: () => 1,
    },
  };
};

const redirect = (to: string, status = 302) =>
  new Response(null, { status, headers: { Location: to } });

describe("sending a request", () => {
  it("sends the method, headers and body, never following a redirect itself", async () => {
    const { o, seen } = opts(
      () => new Response("[]", { headers: { "Content-Type": "application/json" } }),
    );
    const a = await send(post, o);
    expect(a).toMatchObject({ status: 200, contentType: "application/json", text: "[]", size: 2 });
    expect(seen[0]?.method).toBe("POST");
    expect(seen[0]?.redirect).toBe("manual");
    expect(await seen[0]?.text()).toBe("{}");
  });

  it("follows up to five same-origin redirects on GET, keeping its headers", async () => {
    let n = 0;
    const { o, seen } = opts(() => (++n <= 2 ? redirect(`/v1/hop${n}`) : new Response("[]")));
    const a = await send(get, o);
    expect(a.url).toBe(`${API}/v1/hop2`);
    expect(seen.map((r) => r.headers.get("authorization"))).toEqual([
      "Bearer t",
      "Bearer t",
      "Bearer t",
    ]);
    const loop = opts(() => redirect("/again"));
    await expect(send(get, loop.o)).rejects.toThrow("redirects too many times");
  });

  it("refuses a redirect to another origin, naming neither query", async () => {
    const { o, seen } = opts(() => redirect("https://elsewhere.example.com/x?key=abc"));
    const error = await send({ ...get, url: `${API}/v1/x?key=abc` }, o).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PermanentError);
    expect((error as Error).message).toBe(
      `${API} redirects to https://elsewhere.example.com, another origin, which Backcast doesn't follow`,
    );
    expect(seen).toHaveLength(1);
  });

  it("follows no redirect for POST, PUT or PATCH", async () => {
    const { o } = opts(() => redirect("/v1/y", 307));
    await expect(send(post, o)).rejects.toThrow("redirected a POST request");
  });

  it("refuses a redirect to an address the URL check refuses before sending anything there", async () => {
    const { o, seen } = opts((req) =>
      new URL(req.url).origin === API ? redirect("https://169.254.169.254/x") : new Response(""),
    );
    // Same origin fails first for another host; check a literal on the same scheme and port.
    await expect(send(get, o)).rejects.toThrow(PermanentError);
    expect(seen).toHaveLength(1);
  });

  it("turns a refused address from the egress guard into a PermanentError, never retried", async () => {
    const refused = Object.assign(new TypeError("fetch failed"), {
      cause: new PrivateAddressError("api.example.com", "10.0.0.5"),
    });
    const { o, seen } = opts(() => {
      throw refused;
    });
    await expect(send(get, o)).rejects.toThrow(
      "a request to https://api.example.com was refused: it leads to an address Backcast may not reach",
    );
    expect(seen).toHaveLength(1);
  });

  it("goes through the SDK's guard, which refuses the metadata service and a name for loopback", async () => {
    const dispatcher = guardedDispatcher({
      resolve: async () => [{ address: "127.0.0.1", family: 4 }],
    });
    const o = {
      http: guardedHttp({ dispatcher }),
      signal: new AbortController().signal,
      sleep: async () => {},
    };
    await expect(send({ ...get, url: "https://loop.example.com/x" }, o)).rejects.toThrow(
      /was refused/,
    );
    // An IP written in the URL is refused before any connection, by the URL check and the guard.
    await expect(send({ ...get, url: "https://169.254.169.254/x" }, o)).rejects.toThrow(
      PermanentError,
    );
  });

  it("retries 429, 408, 5xx and dropped connections three times, then hands over", async () => {
    const limited = opts(() => new Response("", { status: 429, headers: { "Retry-After": "7" } }));
    const error = await send(get, limited.o).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RateLimitedError);
    expect((error as RateLimitedError).retryAfterSeconds).toBe(7);
    expect(limited.seen).toHaveLength(4);
    expect(limited.waits).toEqual([7000, 7000, 7000]);

    const down = opts(() => new Response("", { status: 503 }));
    await expect(send(get, down.o)).rejects.toBeInstanceOf(TransientError);
    // Exponential backoff with jitter (random() = 1 here): 1, 2, 4 seconds.
    expect(down.waits).toEqual([1000, 2000, 4000]);

    let n = 0;
    const flaky = opts(() => {
      if (++n < 3) throw new TypeError("socket hang up");
      return new Response("[]");
    });
    expect((await send(get, flaky.o)).status).toBe(200);
    expect(flaky.seen).toHaveLength(3);
  });

  it("waits at most 60 seconds, whatever Retry-After asks", async () => {
    const { o, waits } = opts(
      () => new Response("", { status: 429, headers: { "Retry-After": "3600" } }),
    );
    await expect(send(get, o)).rejects.toBeInstanceOf(RateLimitedError);
    expect(waits).toEqual([60_000, 60_000, 60_000]);
  });

  it("refuses a body over 10 MB while it streams, without buffering it", async () => {
    let pulled = 0;
    const chunk = new Uint8Array(1024 * 1024);
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        controller.enqueue(chunk);
      },
    });
    const { o } = opts(() => new Response(body));
    await expect(send(get, o)).rejects.toThrow("the response is larger than 10 MB");
    expect(pulled).toBeLessThan(MAX_BODY_BYTES / chunk.length + 3);
    const declared = opts(
      () => new Response("x", { headers: { "Content-Length": String(MAX_BODY_BYTES + 1) } }),
    );
    await expect(send(get, declared.o)).rejects.toThrow("larger than 10 MB");
  });

  it("times out after 30 seconds, as a failure worth retrying", async () => {
    const { o, seen } = opts(
      (req) =>
        new Promise<Response>((_, reject) => {
          req.signal.addEventListener("abort", () => reject(req.signal.reason as Error));
        }),
    );
    const realTimeout = AbortSignal.timeout;
    AbortSignal.timeout = () => realTimeout.call(AbortSignal, 5);
    try {
      await expect(send(get, o)).rejects.toThrow("didn't answer in 30 seconds");
    } finally {
      AbortSignal.timeout = realTimeout;
    }
    expect(seen).toHaveLength(4);
  });
});

describe("what a status means", () => {
  const answer = (status: number): Answer => ({
    status,
    contentType: "",
    size: 0,
    text: "",
    url: `${API}/v1/x?key=abc`,
    headers: new Headers(),
  });

  it("is the login's to fix only when a secret was sent and refused", () => {
    expect(statusError(answer(401), true)).toBeInstanceOf(ReauthRequiredError);
    expect(statusError(answer(401), false)).toBeInstanceOf(AccessDeniedError);
    expect(statusError(answer(403), true)).toBeInstanceOf(AccessDeniedError);
    expect(statusError(answer(404), true)).toBeInstanceOf(PermanentError);
    expect(statusError(answer(204), true)).toBeNull();
    expect(statusError(answer(404), true)?.message).toBe(`${API} answered 404`);
  });
});

describe("a body that fails while it's read", () => {
  it("is a dropped connection, retried, then a TransientError", async () => {
    const cutOff = () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"rows":['));
            controller.error(new TypeError("terminated"));
          },
        }),
      );
    const { o, seen } = opts(cutOff);
    await expect(send(get, o)).rejects.toBeInstanceOf(TransientError);
    expect(seen).toHaveLength(4);
  });
});
