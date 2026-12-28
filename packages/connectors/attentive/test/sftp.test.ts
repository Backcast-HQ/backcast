// The SFTP transport against an SFTP server in this process, on loopback: allowed only when a
// self-hoster opens the address (BACKCAST_EGRESS_ALLOW), as every connector request is (ADR 0040).
import { timingSafeEqual } from "node:crypto";
import type { AddressInfo } from "node:net";
import { PermanentError, ReauthRequiredError } from "@backcast/connectors-sdk";
import { Server, utils, type Connection } from "ssh2";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { fingerprint, openSftp, type FeedSession } from "../src/index.ts";

const FILES: Record<string, string> = {
  "downloads/examplestore_attentive_email_SMS_20261212.csv":
    "type,timestamp\r\nMESSAGE_RECEIPT,x\r\n",
  "downloads/notes.txt": "not a feed\n",
};
const USER = "examplestore";
const PASSWORD = "fake-password-0000";
const STATUS = { OK: 0, EOF: 1, NO_SUCH_FILE: 2 };

// Not ed25519: ssh2 drops a public key's leading zero bytes when it makes one, so about 1 in 256
// can't be read back.
const hostKey = utils.generateKeyPairSync("ecdsa", { bits: 256 });
const parsedHostKey = utils.parseKey(hostKey.private);
if (parsedHostKey instanceof Error) throw parsedHostKey;
const hostKeyFingerprint = fingerprint(
  (Array.isArray(parsedHostKey) ? parsedHostKey[0] : parsedHostKey).getPublicSSH(),
);

/** A read-only SFTP server holding FILES, answering one login. */
function serve(client: Connection) {
  client.on("authentication", (ctx) => {
    const ok =
      ctx.method === "password" &&
      ctx.username === USER &&
      ctx.password.length === PASSWORD.length &&
      timingSafeEqual(Buffer.from(ctx.password), Buffer.from(PASSWORD));
    if (ok) ctx.accept();
    else ctx.reject(["password"]);
  });
  client.on("ready", () => {
    client.on("session", (accept) => {
      accept().on("sftp", (acceptSftp) => {
        const sftp = acceptSftp();
        const handles = new Map<string, { path: string; listed?: boolean }>();
        let next = 0;
        const open = (path: string) => {
          const h = Buffer.from(String(next++));
          handles.set(h.toString(), { path });
          return h;
        };
        sftp.on("OPENDIR", (id, path) => {
          const dir = path.replace(/^\.\//, "").replace(/\/$/, "");
          if (!Object.keys(FILES).some((f) => f.startsWith(`${dir}/`))) {
            return sftp.status(id, STATUS.NO_SUCH_FILE);
          }
          sftp.handle(id, open(dir));
        });
        sftp.on("READDIR", (id, handle) => {
          const h = handles.get(handle.toString());
          if (!h || h.listed) return sftp.status(id, STATUS.EOF);
          h.listed = true;
          const names = Object.keys(FILES)
            .filter((f) => f.startsWith(`${h.path}/`))
            .map((f) => f.slice(h.path.length + 1));
          sftp.name(
            id,
            names.map((filename) => ({ filename, longname: filename, attrs: {} as never })),
          );
        });
        sftp.on("OPEN", (id, path) => {
          if (FILES[path] === undefined) return sftp.status(id, STATUS.NO_SUCH_FILE);
          sftp.handle(id, open(path));
        });
        sftp.on("READ", (id, handle, offset, length) => {
          const h = handles.get(handle.toString());
          const body = Buffer.from(FILES[h?.path ?? ""] ?? "");
          if (offset >= body.length) return sftp.status(id, STATUS.EOF);
          sftp.data(id, body.subarray(offset, offset + length));
        });
        sftp.on("CLOSE", (id, handle) => {
          handles.delete(handle.toString());
          sftp.status(id, STATUS.OK);
        });
      });
    });
  });
  client.on("error", () => {});
}

describe("the SFTP transport", () => {
  const server = new Server({ hostKeys: [hostKey.private] }, serve);
  let port = 0;
  const previous = process.env.BACKCAST_EGRESS_ALLOW;
  let session: FeedSession | undefined;
  const credentials = (over: Record<string, string> = {}) => ({
    host: `127.0.0.1:${port}`,
    username: USER,
    password: PASSWORD,
    ...over,
  });
  const signal = () => AbortSignal.timeout(10_000);

  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
  });
  afterEach(() => {
    session?.close();
    session = undefined;
    if (previous === undefined) delete process.env.BACKCAST_EGRESS_ALLOW;
    else process.env.BACKCAST_EGRESS_ALLOW = previous;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it("never reaches a private address the self-hoster hasn't opened", async () => {
    delete process.env.BACKCAST_EGRESS_ALLOW;
    await expect(openSftp(credentials(), signal())).rejects.toThrow(
      new PermanentError("the SFTP host leads to an address Backcast may not reach"),
    );
    // A name is checked where it's resolved: localhost is loopback.
    await expect(openSftp(credentials({ host: `localhost:${port}` }), signal())).rejects.toThrow(
      /may not reach/,
    );
  });

  it("lists the downloads folder and reads a file, once the address is opened", async () => {
    process.env.BACKCAST_EGRESS_ALLOW = "127.0.0.1";
    session = await openSftp(credentials({ hostKey: hostKeyFingerprint }), signal());
    const entries = await session.list();
    expect(entries.map((e) => e.path).sort()).toEqual(Object.keys(FILES).sort());
    let text = "";
    for await (const chunk of session.read(
      "downloads/examplestore_attentive_email_SMS_20261212.csv",
    )) {
      text += chunk;
    }
    expect(text).toBe(FILES["downloads/examplestore_attentive_email_SMS_20261212.csv"]);
  });

  it("asks for a reconnect when the password is refused, never naming it", async () => {
    process.env.BACKCAST_EGRESS_ALLOW = "127.0.0.1";
    const error = await openSftp(credentials({ password: "wrong-password-0000" }), signal()).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ReauthRequiredError);
    expect(String((error as Error).message)).not.toContain("wrong-password");
  });

  it("refuses a server whose host key isn't the one given", async () => {
    process.env.BACKCAST_EGRESS_ALLOW = "127.0.0.1";
    const other = `SHA256:${"A".repeat(43)}`;
    await expect(openSftp(credentials({ hostKey: other }), signal())).rejects.toThrow(
      /host key isn't the one/,
    );
  });
});
