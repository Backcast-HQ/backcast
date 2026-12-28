// A host's frame (ADR 0063: HostServices.frame), through a fake plugin: what the core takes from the
// answer, what it does with a bad one, and where it will and won't fetch a logo from.
import { guardedDispatcher, guardedHttp } from "@backcast/connectors-sdk/egress";
import {
  definePlugin,
  FRAME_TIMEOUT_MS,
  type BackcastPlugin,
  type HostServices,
} from "@backcast/plugin-api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { E2E_FRAME } from "../lib/e2e-plugins.ts";
import { LOGO_MAX_BYTES } from "../lib/logo-file.ts";

const registered: BackcastPlugin[] = [];
vi.mock("@backcast/plugins", () => ({ plugins: registered }));

const WORKSPACE = { id: "w1", slug: "acme" };
const BRAND = { id: "b1", name: "Acorn Tea" };
const PNG = Buffer.from(E2E_FRAME.logoUrl.split(",")[1] ?? "", "base64");

/** A fresh copy of the module, with a plugin whose frame is `frame`. */
async function hosted(frame?: unknown) {
  registered.length = 0;
  const services = { frame } as HostServices;
  registered.push(definePlugin({ name: "@example/frame", services: frame ? services : {} }));
  return import("../lib/frame.ts");
}

let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.resetModules();
  errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  errors.mockRestore();
  vi.useRealTimers();
});

describe("a host's frame", () => {
  it("is the core's own with no plugin, or one without the hook", async () => {
    expect(await (await hosted()).askFrame(WORKSPACE, BRAND)).toBeNull();
    expect(errors).not.toHaveBeenCalled();
  });

  it("is asked with the workspace, and the brand where there's one", async () => {
    const frame = vi.fn(async () => E2E_FRAME);
    const { askFrame } = await hosted(frame);
    expect(await askFrame({ ...WORKSPACE, secret: 1 } as never, BRAND)).toEqual({
      name: "Example Agency",
      // Markup is text like any other: React escapes it.
      footer: "Prepared by Example Agency. Questions? Ask <b>your team</b>.",
      poweredBy: false,
      logo: expect.objectContaining({ contentType: "image/png", width: 96, height: 32 }),
    });
    await askFrame(WORKSPACE);
    expect(frame.mock.calls).toEqual([[WORKSPACE, BRAND], [WORKSPACE]]);
  });

  it("is cut to one line of plain text", async () => {
    const { askFrame, FRAME_NAME_MAX, FRAME_FOOTER_MAX } = await hosted(() => ({
      name: `  A${String.fromCharCode(0x202e)}b\n\u0000c${String.fromCharCode(0x2028)}d  ${"x".repeat(200)}`,
      footer: "y".repeat(299) + "\u{1f600}",
      poweredBy: true,
    }));
    const frame = await askFrame(WORKSPACE);
    expect(frame?.name).toMatch(/^Ab c d {2}x+$/);
    expect(frame?.name).toHaveLength(FRAME_NAME_MAX);
    // Never half of a character.
    expect(frame?.footer).toBe("y".repeat(FRAME_FOOTER_MAX - 1));
  });

  it("keeps what it can of a partly bad answer", async () => {
    const { askFrame } = await hosted(() => ({ name: 7, footer: {}, logoUrl: [], poweredBy: 0 }));
    expect(await askFrame(WORKSPACE)).toEqual({
      name: null,
      footer: null,
      logo: null,
      // Only `false` itself takes it off.
      poweredBy: true,
    });
  });

  it("is the core's own when the host answers nothing usable, throws or takes too long", async () => {
    for (const answer of [null, undefined, "x", 1, []]) {
      vi.resetModules();
      expect(await (await hosted(() => answer)).askFrame(WORKSPACE)).toBeNull();
    }
    vi.resetModules();
    const thrown = await hosted(() => {
      throw new Error("down");
    });
    expect(await thrown.askFrame(WORKSPACE)).toBeNull();
    expect(errors).toHaveBeenCalledOnce();
    vi.resetModules();
    vi.useFakeTimers();
    const slow = await hosted(() => new Promise(() => undefined));
    const asked = slow.askFrame(WORKSPACE);
    await vi.advanceTimersByTimeAsync(FRAME_TIMEOUT_MS);
    expect(await asked).toBeNull();
  });
});

describe("a frame's logo", () => {
  const URL_ = "https://cdn.agency.example/logo.png";
  const answers = (body: Uint8Array<ArrayBuffer> | null, init: ResponseInit = {}) =>
    vi.fn(async (_request: Request) => new Response(body, init));
  const bytes = new Uint8Array(PNG);

  it("is fetched once and kept for five minutes", async () => {
    const { frameLogo } = await hosted();
    let now = 0;
    const http = answers(bytes);
    const get = () => frameLogo(URL_, { http, now: () => now });
    const [one, two] = await Promise.all([get(), get()]);
    expect(one).toBe(two);
    expect(one).toMatchObject({ contentType: "image/png", width: 96 });
    now = 299_999;
    await get();
    expect(http).toHaveBeenCalledTimes(1);
    const request = http.mock.calls[0]?.[0];
    expect(request?.redirect).toBe("manual");
    // Nothing of the reader's goes with it.
    expect([...(request?.headers.keys() ?? [])]).toEqual(["accept"]);
    now = 300_000;
    await get();
    expect(http).toHaveBeenCalledTimes(2);
  });

  it("is only an https address or an image in the answer itself", async () => {
    const { frameLogo } = await hosted();
    const http = answers(bytes);
    for (const url of [
      "http://cdn.agency.example/logo.png",
      "//cdn.agency.example/logo.png",
      "/logo.png",
      "https://user:pass@cdn.agency.example/logo.png",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "data:image/svg+xml;base64,PHN2Zz4=",
      "data:text/html;base64,PHA+",
      `data:image/png;base64,${Buffer.from("not an image").toString("base64")}`,
      `https://cdn.agency.example/${"x".repeat(2000)}`,
      "",
      null,
      7,
    ]) {
      expect(await frameLogo(url, { http }), String(url)).toBeNull();
    }
    expect(http).not.toHaveBeenCalled();
  });

  it("is dropped, and not asked for again for a minute, when the address gives none", async () => {
    const { frameLogo } = await hosted();
    let now = 0;
    const bad = [
      answers(null, { status: 302, headers: { location: "http://169.254.169.254/" } }),
      answers(bytes, { status: 500 }),
      answers(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>")),
      answers(new Uint8Array(LOGO_MAX_BYTES + 1)),
      vi.fn(async (_request: Request): Promise<Response> => {
        throw new Error("https://cdn.agency.example/?signature=secret refused");
      }),
    ];
    for (const [i, http] of bad.entries()) {
      const url = `${URL_}?${i}`;
      expect(await frameLogo(url, { http, now: () => now })).toBeNull();
      expect(await frameLogo(url, { http, now: () => now })).toBeNull();
      expect(http).toHaveBeenCalledTimes(1);
    }
    expect(JSON.stringify(errors.mock.calls)).not.toContain("secret");
    now = 60_000;
    const back = answers(bytes);
    expect(await frameLogo(`${URL_}?0`, { http: back, now: () => now })).not.toBeNull();
  });

  it("is never fetched from a private address, by name or by number", async () => {
    const { frameLogo } = await hosted();
    const http = guardedHttp({
      dispatcher: guardedDispatcher({
        resolve: async () => [{ address: "169.254.169.254", family: 4 }],
      }),
    });
    for (const url of [
      "https://metadata.agency.example/",
      "https://127.0.0.1/",
      "https://[::1]/",
    ]) {
      expect(await frameLogo(url, { http }), url).toBeNull();
    }
    expect(errors).toHaveBeenCalledTimes(3);
  });

  it("keeps at most 50, dropping the oldest", async () => {
    const { frameLogo } = await hosted();
    const http = answers(null, { status: 404 });
    for (let i = 0; i < 51; i++) await frameLogo(`${URL_}?${i}`, { http });
    await frameLogo(`${URL_}?50`, { http });
    expect(http).toHaveBeenCalledTimes(51);
    await frameLogo(`${URL_}?0`, { http });
    expect(http).toHaveBeenCalledTimes(52);
  });
});
