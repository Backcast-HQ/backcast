import { createServer } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { E2E_CUSTOM } from "../playwright.subdomains.config.ts";

// Request lines no browser sends, over a raw socket (ADR 0063): the Host header alone says which
// site a request is for, and the server never fetches a page from a host the request line names.

/** Sends one request as written, and returns what came back. */
function send(port: number, line: string, host: string, method = "GET"): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, "127.0.0.1");
    let answer = "";
    socket.on("data", (data) => (answer += data.toString("latin1")));
    socket.on("close", () => resolve(answer));
    socket.on("error", reject);
    // Cookies that get past the proxy, which only looks for whether there are any.
    const cookies = "backcast-workspace=x; backcast-shared.session_token=x.y";
    socket.write(
      `${method} ${line} HTTP/1.1\r\nHost: ${host}:${port}\r\nCookie: ${cookies}\r\n` +
        `Content-Length: 0\r\nConnection: close\r\n\r\n`,
    );
  });
}

test("a request line naming another host gets no page, from here or from there", async ({
  baseURL,
}, info) => {
  test.skip(info.project.name !== "subdomains-desktop", "no browser in it");
  const port = Number(new URL(baseURL ?? "").port);
  const reached: string[] = [];
  const elsewhere = createServer((request, response) => {
    reached.push(request.url ?? "");
    response.end("ELSEWHERE");
  });
  await new Promise<void>((resolve) => elsewhere.listen(0, "127.0.0.1", resolve));
  const there = `127.0.0.1:${(elsewhere.address() as AddressInfo).port}`;
  try {
    // As it should be, to know the server answers at all.
    expect(await send(port, "/health", E2E_CUSTOM.host)).toMatch(/^HTTP\/1\.1 307/);
    for (const host of [E2E_CUSTOM.host, "acme.backcast.test", "app.backcast.test"]) {
      for (const line of [
        `http://${there}/health`,
        `http:/${there}/health`,
        `//${there}/health`,
        `/\\${there}/health`,
        `@${there}/health`,
        `http://app.backcast.test:${port}/sign-in`,
        `http://app.backcast.test:${port}/api/health`,
        `http://${E2E_CUSTOM.host}:${port}/health`,
      ]) {
        for (const method of ["GET", "POST"]) {
          const answer = await send(port, line, host, method);
          const what = `${method} ${line} to ${host}`;
          // Next's own 308 or 400, or the proxy's 421: never a page, a cookie or another host's.
          expect(answer.split("\r\n")[0], what).toMatch(/^HTTP\/1\.1 (?:308|400|421) /);
          expect(answer, what).not.toMatch(/\r\nset-cookie:/i);
          expect(answer, what).not.toContain("ELSEWHERE");
        }
      }
    }
    expect(reached).toEqual([]);
  } finally {
    elsewhere.close();
  }
});
