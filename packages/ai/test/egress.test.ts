// Where provider calls may go: public addresses, private ones only as BACKCAST_AI_EGRESS_ALLOW
// lists them (host and port), never cloud metadata, and every redirect hop checked, with the key
// dropped on a hop to another origin.
import { createServer, type IncomingMessage, type Server } from "node:http";
import { createServer as createTcpServer, type AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  aiDispatcher,
  aiEgressPolicy,
  aiFetch,
  isMetadataAddress,
  PRIVATE_REFUSAL,
  RefusedUrlError,
  refuseBaseUrl,
  resetPools,
} from "../src/index.ts";

const allow = (list: string) => aiEgressPolicy({ BACKCAST_AI_EGRESS_ALLOW: list });
const closed = allow("");

describe("aiEgressPolicy", () => {
  it("allows public addresses and refuses private, loopback and link-local ones by default", () => {
    expect(closed.opened).toBe(false);
    expect(closed.allows("api.example.com", 443, "8.8.8.8")).toBe(true);
    expect(closed.allows("api.example.com", 443, "2606:4700:4700::1111")).toBe(true);
    for (const address of [
      "127.0.0.1",
      "::1",
      "10.0.0.5",
      "192.168.1.2",
      "172.17.0.2",
      "fe80::1",
    ]) {
      expect(closed.allows("localhost", 11434, address), address).toBe(false);
    }
  });

  it("allows a listed host on its port only", () => {
    const policy = allow("localhost:11434, ollama:11434,Host.Docker.Internal:1234");
    expect(policy.opened).toBe(true);
    expect(policy.allows("localhost", 11434, "127.0.0.1")).toBe(true);
    expect(policy.allows("localhost", 11434, "::1")).toBe(true);
    expect(policy.allows("LOCALHOST.", 11434, "127.0.0.1")).toBe(true);
    expect(policy.allows("ollama", 11434, "172.18.0.4")).toBe(true);
    expect(policy.allows("host.docker.internal", 1234, "192.168.65.254")).toBe(true);
    // Another port on the same host, or the port under another name, stays refused.
    expect(policy.allows("localhost", 5432, "127.0.0.1")).toBe(false);
    expect(policy.allows("ollama", 5432, "172.18.0.4")).toBe(false);
    expect(policy.allows("db", 11434, "172.18.0.3")).toBe(false);
    expect(policy.allows("rebind.example.com", 11434, "127.0.0.1")).toBe(false);
  });

  it("allows listed addresses and CIDR ranges, with or without a port", () => {
    const policy = allow("127.0.0.1:1234,10.0.5.0/24:11434,192.168.1.20,[::1]:11434,fd12::/16");
    expect(policy.allows("127.0.0.1", 1234, "127.0.0.1")).toBe(true);
    expect(policy.allows("lm.example.com", 1234, "127.0.0.1")).toBe(true);
    expect(policy.allows("127.0.0.1", 1235, "127.0.0.1")).toBe(false);
    expect(policy.allows("10.0.5.9", 11434, "10.0.5.9")).toBe(true);
    expect(policy.allows("10.0.5.9", 80, "10.0.5.9")).toBe(false);
    expect(policy.allows("10.0.6.9", 11434, "10.0.6.9")).toBe(false);
    expect(policy.allows("192.168.1.20", 9999, "192.168.1.20")).toBe(true);
    expect(policy.allows("::1", 11434, "::1")).toBe(true);
    expect(policy.allows("::1", 11435, "::1")).toBe(false);
    expect(policy.allows("fd12::5", 1, "fd12::5")).toBe(true);
    expect(policy.allows("fd13::5", 1, "fd13::5")).toBe(false);
    // An IPv4-mapped IPv6 address is the IPv4 address it carries.
    expect(policy.allows("x", 9999, "::ffff:192.168.1.20")).toBe(true);
  });

  it("never allows a cloud metadata address, even listed", () => {
    const policy = allow(
      "169.254.169.254,169.254.0.0/16:80,metadata.google.internal:80,[fd00:ec2::254],168.63.129.16",
    );
    expect(policy.allows("169.254.169.254", 80, "169.254.169.254")).toBe(false);
    expect(policy.allows("metadata.google.internal", 80, "169.254.169.254")).toBe(false);
    expect(policy.allows("fd00:ec2::254", 80, "fd00:ec2::254")).toBe(false);
    expect(policy.allows("168.63.129.16", 80, "168.63.129.16")).toBe(false);
  });

  it.each([
    "localhost:",
    "localhost:0",
    "localhost:65536",
    "localhost:abc",
    "a:b:c:d",
    "10.1",
    "10.1:80",
    "10.0.0.0/33",
    "[localhost]:80",
    "[fd00::/129]",
    "http://localhost:11434",
    "bad host:80",
  ])("refuses the entry %s, naming it", (entry) => {
    expect(() => allow(`localhost:11434,${entry}`)).toThrow(`"${entry}"`);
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
  it("refuses loopback, private and local names by default, with the same sentence", () => {
    for (const url of [
      "http://localhost:11434/v1",
      "http://127.0.0.1:1234/v1",
      "http://10.0.0.5/v1",
      "http://[::1]:11434/v1",
      "http://ollama:11434/v1",
      "http://ollama.internal/v1",
      "http://db:5432/",
    ]) {
      expect(refuseBaseUrl(url, closed), url).toBe(PRIVATE_REFUSAL);
    }
    expect(PRIVATE_REFUSAL).toMatch(/BACKCAST_AI_EGRESS_ALLOW/);
    expect(refuseBaseUrl("https://api.example.com/v1", closed)).toBeNull();
  });

  it("allows listed local model servers, and only on their ports", () => {
    const policy = allow("localhost:11434,127.0.0.1:1234");
    expect(refuseBaseUrl("http://localhost:11434/v1", policy)).toBeNull();
    expect(refuseBaseUrl("http://127.0.0.1:1234/v1", policy)).toBeNull();
    expect(refuseBaseUrl("http://127.0.0.1:5432/", policy)).toBe(PRIVATE_REFUSAL);
    expect(refuseBaseUrl("http://127.0.0.1/", policy)).toBe(PRIVATE_REFUSAL);
    // A name is left to the connection's own check once anything is listed.
    expect(refuseBaseUrl("http://localhost:5432/", policy)).toBeNull();
  });

  it("refuses cloud metadata always, however it's written", () => {
    const policy = allow("169.254.0.0/16,[fd00:ec2::254]");
    for (const url of [
      "http://169.254.169.254/latest",
      "http://[fd00:ec2::254]/",
      "http://[::ffff:169.254.169.254]/",
      "http://0xa9fea9fe/",
      "http://2852039166/",
    ]) {
      expect(refuseBaseUrl(url, policy), url).toMatch(/metadata/);
    }
  });

  it("refuses other schemes and logins in the URL", () => {
    expect(refuseBaseUrl("ftp://example.com", closed)).toMatch(/http/);
    expect(refuseBaseUrl("file:///etc/passwd", closed)).toMatch(/http/);
    expect(refuseBaseUrl("https://u:p@example.com", closed)).toMatch(/login/);
    expect(refuseBaseUrl("not a url", closed)).toMatch(/isn't a URL/);
  });

  it("reads the environment's setting by default", () => {
    const before = process.env.BACKCAST_AI_EGRESS_ALLOW;
    try {
      delete process.env.BACKCAST_AI_EGRESS_ALLOW;
      expect(refuseBaseUrl("http://localhost:11434/v1")).toBe(PRIVATE_REFUSAL);
      process.env.BACKCAST_AI_EGRESS_ALLOW = "localhost:11434";
      expect(refuseBaseUrl("http://localhost:11434/v1")).toBeNull();
    } finally {
      if (before === undefined) delete process.env.BACKCAST_AI_EGRESS_ALLOW;
      else process.env.BACKCAST_AI_EGRESS_ALLOW = before;
      resetPools();
    }
  });
});

describe("aiFetch", () => {
  let server: Server;
  let base: string;
  let port: string;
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
      if (req.url === "/same") {
        res.writeHead(307, { location: "/ok" }).end();
      } else if (req.url === "/other") {
        // The same server under another origin (localhost vs 127.0.0.1).
        res.writeHead(307, { location: `http://localhost:${port}/ok` }).end();
      } else if (req.url === "/metadata") {
        res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data/" }).end();
      } else if (req.url === "/database") {
        res.writeHead(307, { location: "http://127.0.0.1:5432/" }).end();
      } else if (req.url === "/loop") {
        res.writeHead(302, { location: "/loop" }).end();
      } else {
        res.writeHead(200, { "content-type": "application/json" }).end('{"ok":true}');
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = String((server.address() as AddressInfo).port);
    base = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  afterEach(() => {
    seen.length = 0;
  });

  const listed = () => allow(`127.0.0.1:${port},localhost:${port}`);

  const post = (path: string, policy = listed()) =>
    aiFetch({ policy })(`${base}${path}`, {
      method: "POST",
      headers: { authorization: "Bearer sk-test", "x-api-key": "sk-test" },
      body: '{"hello":1}',
    });

  it("reaches a listed local server and repeats a 307 with its body and key on the same origin", async () => {
    const res = await post("/same");
    expect(res.status).toBe(200);
    expect(seen.map((s) => [s.path, s.method, s.auth, s.body])).toEqual([
      ["/same", "POST", "Bearer sk-test", '{"hello":1}'],
      ["/ok", "POST", "Bearer sk-test", '{"hello":1}'],
    ]);
  });

  it("drops the key on a redirect to another origin", async () => {
    await post("/other");
    expect(seen[1]).toMatchObject({ path: "/ok", method: "POST" });
    expect(seen[1]?.auth).toBeUndefined();
    expect(seen[1]?.xKey).toBeUndefined();
  });

  it("refuses a redirect to cloud metadata, to an unlisted port, and endless redirects", async () => {
    await expect(post("/metadata")).rejects.toBeInstanceOf(RefusedUrlError);
    await expect(post("/database")).rejects.toThrow(PRIVATE_REFUSAL);
    await expect(post("/loop")).rejects.toThrow(/too many/);
  });

  it("refuses the local server when nothing lists it, sending nothing", async () => {
    await expect(post("/ok", closed)).rejects.toThrow(PRIVATE_REFUSAL);
    await expect(post("/ok", allow("127.0.0.1:1"))).rejects.toThrow(PRIVATE_REFUSAL);
    expect(seen).toHaveLength(0);
  });

  it("says the same for a refused port whether or not anything listens there", async () => {
    // A listening port and a port with nothing behind it, both unlisted: one sentence, no request.
    const policy = allow("localhost:1");
    const open = aiFetch({ policy })(`http://localhost:${port}/ok`);
    const shut = aiFetch({ policy })("http://localhost:2/ok");
    const [a, b] = await Promise.allSettled([open, shut]);
    expect(a).toMatchObject({ status: "rejected", reason: { message: PRIVATE_REFUSAL } });
    expect(b).toMatchObject({ status: "rejected", reason: { message: PRIVATE_REFUSAL } });
    expect(seen).toHaveLength(0);
  });

  // A name that resolves to a refused address: the check runs on the address connected to.
  const byName = (address: string, list: string) => {
    const policy = allow(list);
    const dispatcher = aiDispatcher(policy, { resolve: async () => [{ address, family: 4 }] });
    return aiFetch({ policy, dispatcher })(`http://model.example.com:${port}/ok`, {
      method: "POST",
      body: "{}",
    });
  };

  it("offers HTTP/1.1 alone over TLS, not HTTP/2", async () => {
    let hello = "";
    const tls = createTcpServer((socket) => {
      socket.on("error", () => {});
      socket.once("data", (data) => {
        hello = data.toString("latin1");
        socket.destroy();
      });
    });
    await new Promise<void>((done) => tls.listen(0, "127.0.0.1", done));
    const at = (tls.address() as AddressInfo).port;
    const policy = allow(`127.0.0.1:${at}`);
    const dispatcher = aiDispatcher(policy);
    const failed = aiFetch({ policy, dispatcher })(`https://127.0.0.1:${at}/ok`);
    await expect(failed).rejects.toThrow();
    await dispatcher.close();
    // The names in the client's first message: a length byte, then the protocol.
    expect(hello).toContain("\x08http/1.1");
    expect(hello).not.toContain("\x02h2");
    await new Promise<void>((done) => tls.close(() => done()));
  });

  it("checks the address a name resolves to, not only the URL", async () => {
    expect((await byName("127.0.0.1", `127.0.0.1:${port}`)).status).toBe(200);
    expect((await byName("127.0.0.1", `model.example.com:${port}`)).status).toBe(200);
    expect(seen).toHaveLength(2);
    // The same name resolving to cloud metadata, or to a private address nobody listed.
    await expect(byName("169.254.169.254", "169.254.0.0/16")).rejects.toBeInstanceOf(
      RefusedUrlError,
    );
    await expect(byName("100.100.100.200", "100.64.0.0/10")).rejects.toBeInstanceOf(
      RefusedUrlError,
    );
    await expect(byName("127.0.0.1", "")).rejects.toThrow(PRIVATE_REFUSAL);
    await expect(byName("127.0.0.1", "127.0.0.1:1")).rejects.toThrow(PRIVATE_REFUSAL);
    expect(seen).toHaveLength(2);
  });
});
