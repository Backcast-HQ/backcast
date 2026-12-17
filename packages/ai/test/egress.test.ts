// Where provider calls may go: private addresses by default, never cloud metadata, and every
// redirect hop checked, with the key dropped on a hop to another origin.
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { guardedDispatcher } from "@backcast/connectors-sdk/egress";
import {
  addressPolicy,
  aiFetch,
  isMetadataAddress,
  privateUrlsAllowed,
  RefusedUrlError,
  refuseBaseUrl,
} from "../src/index.ts";

describe("privateUrlsAllowed", () => {
  it("allows private addresses unless set exactly to off", () => {
    expect(privateUrlsAllowed({})).toBe(true);
    expect(privateUrlsAllowed({ BACKCAST_AI_PRIVATE_URLS: "on" })).toBe(true);
    expect(privateUrlsAllowed({ BACKCAST_AI_PRIVATE_URLS: "off" })).toBe(false);
  });
});

describe("isMetadataAddress", () => {
  it.each([
    "169.254.169.254",
    "169.254.0.1",
    "fd00:ec2::254",
    "::ffff:169.254.169.254",
    "::169.254.169.254",
    "64:ff9b::a9fe:a9fe",
    "2002:a9fe:a9fe::1",
    "[fd00:ec2::254]",
    "fd20:ce::254",
    "100.100.100.200",
    "::ffff:100.100.100.200",
    "64:ff9b::6464:64c8",
    "192.0.0.192",
    "168.63.129.16",
    "64:ff9b:1:a9fe:a9:fe00::",
    "64:ff9b:1:a9:fe:a9fe::",
    "64:ff9b:1:abcd:a9:fea9:fe00:0",
  ])("refuses %s", (address) => {
    expect(isMetadataAddress(address)).toBe(true);
  });

  it.each(["127.0.0.1", "10.0.0.5", "192.168.1.2", "8.8.8.8", "::1", "2001:4860::8888", "x"])(
    "passes %s",
    (address) => {
      expect(isMetadataAddress(address)).toBe(false);
    },
  );
});

describe("refuseBaseUrl", () => {
  it("allows local model servers by default", () => {
    expect(refuseBaseUrl("http://localhost:11434/v1", true)).toBeNull();
    expect(refuseBaseUrl("http://127.0.0.1:1234/v1", true)).toBeNull();
    expect(refuseBaseUrl("http://10.0.0.5/v1", true)).toBeNull();
    expect(refuseBaseUrl("https://api.example.com/v1", true)).toBeNull();
  });

  it("refuses cloud metadata always, however it's written", () => {
    for (const url of [
      "http://169.254.169.254/latest",
      "http://[fd00:ec2::254]/",
      "http://[::ffff:169.254.169.254]/",
      "http://0xa9fea9fe/",
      "http://2852039166/",
    ]) {
      expect(refuseBaseUrl(url, true), url).toMatch(/metadata/);
    }
  });

  it("refuses private and local names when private URLs are off", () => {
    expect(refuseBaseUrl("http://localhost:11434/v1", false)).toMatch(/local network/);
    expect(refuseBaseUrl("http://127.0.0.1/v1", false)).toMatch(/isn't public/);
    expect(refuseBaseUrl("http://ollama.internal/v1", false)).toMatch(/local network/);
    expect(refuseBaseUrl("https://api.example.com/v1", false)).toBeNull();
  });

  it("refuses other schemes and logins in the URL", () => {
    expect(refuseBaseUrl("ftp://example.com", true)).toMatch(/http/);
    expect(refuseBaseUrl("file:///etc/passwd", true)).toMatch(/http/);
    expect(refuseBaseUrl("https://u:p@example.com", true)).toMatch(/login/);
    expect(refuseBaseUrl("not a url", true)).toMatch(/isn't a URL/);
  });
});

describe("aiFetch", () => {
  let server: Server;
  let base: string;
  const seen: { path: string; method: string; auth?: string; xKey?: string; body: string }[] = [];

  const read = (req: IncomingMessage) =>
    new Promise<string>((resolve) => {
      let body = "";
      req.on("data", (c: Buffer) => (body += c.toString()));
      req.on("end", () => resolve(body));
    });

  beforeAll(async () => {
    server = createServer(async (req, res) => {
      const body = await read(req);
      seen.push({
        path: req.url ?? "",
        method: req.method ?? "",
        ...(req.headers.authorization ? { auth: req.headers.authorization } : {}),
        ...(typeof req.headers["x-api-key"] === "string" ? { xKey: req.headers["x-api-key"] } : {}),
        body,
      });
      const { port } = server.address() as AddressInfo;
      if (req.url === "/same") {
        res.writeHead(307, { location: "/ok" }).end();
      } else if (req.url === "/other") {
        // The same server under another origin (localhost vs 127.0.0.1).
        res.writeHead(307, { location: `http://localhost:${port}/ok` }).end();
      } else if (req.url === "/metadata") {
        res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data/" }).end();
      } else if (req.url === "/loop") {
        res.writeHead(302, { location: "/loop" }).end();
      } else {
        res.writeHead(200, { "content-type": "application/json" }).end('{"ok":true}');
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  const post = (path: string, allowPrivate = true) =>
    aiFetch({ allowPrivate })(`${base}${path}`, {
      method: "POST",
      headers: { authorization: "Bearer sk-test", "x-api-key": "sk-test" },
      body: '{"hello":1}',
    });

  it("reaches a local server and repeats a 307 with its body and key on the same origin", async () => {
    seen.length = 0;
    const res = await post("/same");
    expect(res.status).toBe(200);
    expect(seen.map((s) => [s.path, s.method, s.auth, s.body])).toEqual([
      ["/same", "POST", "Bearer sk-test", '{"hello":1}'],
      ["/ok", "POST", "Bearer sk-test", '{"hello":1}'],
    ]);
  });

  it("drops the key on a redirect to another origin", async () => {
    seen.length = 0;
    await post("/other");
    expect(seen[1]).toMatchObject({ path: "/ok", method: "POST" });
    expect(seen[1]?.auth).toBeUndefined();
    expect(seen[1]?.xKey).toBeUndefined();
  });

  it("refuses a redirect to cloud metadata, and endless redirects", async () => {
    await expect(post("/metadata")).rejects.toBeInstanceOf(RefusedUrlError);
    await expect(post("/loop")).rejects.toThrow(/too many/);
  });

  it("refuses the local server when private URLs are off", async () => {
    await expect(post("/ok", false)).rejects.toBeInstanceOf(RefusedUrlError);
  });

  // A name that resolves to a refused address: the check runs on the address connected to.
  const byName = (address: string, allowPrivate: boolean) => {
    const port = new URL(base).port;
    const dispatcher = guardedDispatcher({
      resolve: async () => [{ address, family: 4 }],
      allow: addressPolicy(allowPrivate),
    });
    return aiFetch({ allowPrivate, dispatcher })(`http://model.example.com:${port}/ok`, {
      method: "POST",
      body: "{}",
    });
  };

  it("checks the address a name resolves to, not only the URL", async () => {
    seen.length = 0;
    expect((await byName("127.0.0.1", true)).status).toBe(200);
    expect(seen).toHaveLength(1);
    // The same name resolving to cloud metadata, or to a private address with private URLs off.
    await expect(byName("169.254.169.254", true)).rejects.toBeInstanceOf(RefusedUrlError);
    await expect(byName("100.100.100.200", true)).rejects.toBeInstanceOf(RefusedUrlError);
    await expect(byName("127.0.0.1", false)).rejects.toBeInstanceOf(RefusedUrlError);
    expect(seen).toHaveLength(1);
  });
});
