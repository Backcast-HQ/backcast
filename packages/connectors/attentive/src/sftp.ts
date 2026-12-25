// The SFTP account Attentive sets up for a brand's data feeds (ADR 0055). A connector's requests
// normally go through `ctx.http`, which reaches public addresses only (ADR 0040); SFTP isn't HTTP,
// so this file holds its connections to the same policy: an address written as the host must pass
// it, and a name is resolved once, inside the socket's own lookup, and refused unless every address
// it answers passes. The password and key go to ssh2 and nowhere else: never logged or put in an
// error.
import { createHash } from "node:crypto";
import { connect as tcpConnect, isIP } from "node:net";
import { PermanentError, ReauthRequiredError, TransientError } from "@backcast/connectors-sdk";
import { egressPolicy, guardedLookup, privateAddressIn } from "@backcast/connectors-sdk/egress";
import { Client, type SFTPWrapper } from "ssh2";
import { z } from "zod";

/** `host`, or `host:port`; a bracketed IPv6 address may carry a port too. */
const HOST =
  /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*|\[[0-9A-Fa-f:.]+\])(?::\d{1,5})?$/;

export const credentialsSchema = z
  .object({
    /** The SFTP server Attentive names, with `:port` when it isn't 22. */
    host: z.string().max(260).regex(HOST),
    username: z.string().min(1).max(200),
    password: z.string().min(1).max(1000).optional(),
    /** An OpenSSH or PEM private key, for an account set up with a key instead of a password. */
    privateKey: z.string().min(1).max(20_000).optional(),
    /** The server's host key, as `ssh-keygen -l` prints it (`SHA256:` and 43 characters). */
    hostKey: z
      .string()
      .regex(/^SHA256:[A-Za-z0-9+/]{43}=?$/)
      .optional(),
  })
  .refine((c) => c.password !== undefined || c.privateKey !== undefined, {
    message: "a password or a private key",
    path: ["password"],
  });
export type Credentials = z.infer<typeof credentialsSchema>;

/** The host and port the credentials name. */
export function hostAndPort(host: string): { host: string; port: number } {
  const bracketed = /^\[([^\]]+)\](?::(\d+))?$/.exec(host);
  const [, name = host, port] = bracketed ?? /^([^:]+)(?::(\d+))?$/.exec(host) ?? [];
  const n = port === undefined ? 22 : Number(port);
  if (!Number.isInteger(n) || n < 1 || n > 65_535) {
    throw new PermanentError("the SFTP host's port isn't a port number");
  }
  return { host: name.toLowerCase(), port: n };
}

/** One account's login, as a connection names it: `username@host`. */
export function accountOf(credentials: Pick<Credentials, "host" | "username">): string {
  const { host, port } = hostAndPort(credentials.host);
  return `${credentials.username}@${port === 22 ? host : `${host}:${port}`}`;
}

/** A file in the feed's folder. */
export interface FeedEntry {
  /** Its path on the server, to read it by. */
  path: string;
  /** Its name, which says the feed and day. */
  name: string;
}

/** An open SFTP session on the feed's folder. */
export interface FeedSession {
  list(): Promise<FeedEntry[]>;
  /** A file's text, as it arrives. */
  read(path: string): AsyncIterable<string>;
  close(): void;
}

export type OpenFeed = (credentials: Credentials, signal: AbortSignal) => Promise<FeedSession>;

/**
 * Where the feeds' files are: the account's downloads folder, or its home folder where it has
 * none.
 */
export const FEED_FOLDERS = ["downloads", "."] as const;

const READY_TIMEOUT_MS = 30_000;
const NO_SUCH_FILE = 2;

/** Drops a base64 value's trailing padding, without a regex that backtracks on long runs of "=". */
function unpadded(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === "=") end -= 1;
  return value.slice(0, end);
}

/** The SHA-256 fingerprint of a host key, as `ssh-keygen -l` prints it. */
export function fingerprint(key: Buffer): string {
  return `SHA256:${unpadded(createHash("sha256").update(key).digest("base64"))}`;
}

/** Why a connection failed, as the runner's error, never naming a credential. */
function connectError(error: unknown, hostKeyRefused: boolean): Error {
  if (hostKeyRefused) {
    return new PermanentError("the SFTP server's host key isn't the one the connection was given");
  }
  if (privateAddressIn(error)) {
    return new PermanentError("the SFTP host leads to an address Backcast may not reach");
  }
  const e = error as { level?: string; code?: string; message?: string };
  if (e.level === "client-authentication") {
    return new ReauthRequiredError("the SFTP server refused the username and password or key");
  }
  if (e.code === "ENOTFOUND") return new PermanentError("the SFTP host has no address");
  return new TransientError("couldn't reach the SFTP server", { cause: error });
}

/**
 * Opens an SFTP session through the egress policy: the socket's lookup, or the address written
 * as the host, must pass it. When the credentials name a host key, any other key is refused.
 */
export const openSftp: OpenFeed = async (credentials, signal) => {
  signal.throwIfAborted();
  const { host, port } = hostAndPort(credentials.host);
  const literal = host.replace(/^\[|\]$/g, "");
  const policy = egressPolicy();
  if (isIP(literal) && !policy.allows(literal)) {
    throw new PermanentError("the SFTP host leads to an address Backcast may not reach");
  }
  const sock = tcpConnect({ host: literal, port, lookup: guardedLookup(undefined, policy.allows) });
  const client = new Client();
  const close = () => {
    client.end();
    sock.destroy();
  };
  signal.addEventListener("abort", close, { once: true });
  let hostKeyRefused = false;
  const wanted = credentials.hostKey === undefined ? undefined : unpadded(credentials.hostKey);
  try {
    await new Promise<void>((resolve, reject) => {
      sock.once("error", reject);
      client.once("error", reject);
      client.once("ready", resolve);
      client.connect({
        sock,
        username: credentials.username,
        ...(credentials.password === undefined ? {} : { password: credentials.password }),
        ...(credentials.privateKey === undefined ? {} : { privateKey: credentials.privateKey }),
        hostVerifier: (key: Buffer) => {
          if (wanted === undefined || fingerprint(key) === wanted) return true;
          hostKeyRefused = true;
          return false;
        },
        readyTimeout: READY_TIMEOUT_MS,
      });
    });
    // From here a dropped connection fails the request in flight, which says so: an error event
    // with no listener would end the process.
    client.on("error", () => {});
    sock.on("error", () => {});
    const sftp = await new Promise<SFTPWrapper>((resolve, reject) =>
      client.sftp((error, s) => (error ? reject(error) : resolve(s))),
    );
    return session(sftp, close);
  } catch (error) {
    close();
    signal.removeEventListener("abort", close);
    signal.throwIfAborted();
    throw connectError(error, hostKeyRefused);
  }
};

function readdir(sftp: SFTPWrapper, folder: string): Promise<string[] | null> {
  return new Promise((resolve, reject) =>
    sftp.readdir(folder, (error, list) => {
      if ((error as { code?: number } | undefined)?.code === NO_SUCH_FILE) resolve(null);
      else if (error) reject(new TransientError("couldn't list the SFTP folder", { cause: error }));
      else resolve(list.map((f) => f.filename));
    }),
  );
}

function session(sftp: SFTPWrapper, close: () => void): FeedSession {
  return {
    async list() {
      for (const folder of FEED_FOLDERS) {
        const names = await readdir(sftp, folder);
        if (names !== null) {
          return names.map((name) => ({ name, path: folder === "." ? name : `${folder}/${name}` }));
        }
      }
      throw new PermanentError("the SFTP account has no downloads folder");
    },
    async *read(path) {
      const decoder = new TextDecoder("utf-8");
      const stream = sftp.createReadStream(path);
      // The file's handle is closed after its last chunk: wait for that, so closing the session
      // never cuts it off, and let a late failure go, as the text is already read.
      const closed = new Promise<void>((resolve) => stream.once("close", resolve));
      try {
        for await (const chunk of stream as AsyncIterable<Buffer>) {
          yield decoder.decode(chunk, { stream: true });
        }
      } catch (error) {
        throw new TransientError("couldn't read a file from the SFTP account", { cause: error });
      } finally {
        stream.on("error", () => {});
        stream.destroy();
        await closed;
      }
      yield decoder.decode();
    },
    close,
  };
}
