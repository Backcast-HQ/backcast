// Stands in for the brand's SFTP account: the fixture files as its downloads folder, each read in
// small chunks so records and quoted fields split across them.
import { readdirSync, readFileSync } from "node:fs";
import type { FeedSession, OpenFeed } from "../src/index.ts";

export const FEED_DIR = new URL("./fixtures/feed/", import.meta.url);

export const CREDENTIALS = {
  host: "sftp.example.com",
  username: "examplestore",
  password: "fake-password-0000",
};
export const CONFIG = { account: "examplestore@sftp.example.com", currency: "USD" };

/** The connector reads files, never HTTP: any request is a bug. */
export const noHttp = async (): Promise<Response> => {
  throw new Error("the Attentive connector made an HTTP request");
};

export function fixtureFeed(opts: { chunk?: number; opened?: string[] } = {}): OpenFeed {
  const chunk = opts.chunk ?? 97;
  return async (_credentials, signal) => {
    signal.throwIfAborted();
    const session: FeedSession = {
      list: async () => readdirSync(FEED_DIR).map((name) => ({ name, path: `downloads/${name}` })),
      async *read(path) {
        opts.opened?.push(path);
        const text = readFileSync(new URL(path.replace(/^downloads\//, ""), FEED_DIR), "utf8");
        for (let i = 0; i < text.length; i += chunk) yield text.slice(i, i + chunk);
      },
      close: () => {},
    };
    return session;
  };
}
