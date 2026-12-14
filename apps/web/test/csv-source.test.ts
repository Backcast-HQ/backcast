// Connecting a CSV file by its link end to end, against a real database and the real CSV
// connector answering from a stand-in server: a login (with or without a header) is saved without
// listing accounts, a link reads the file's columns, and a mapping is checked against the file as
// it is when saved.
import { randomBytes, randomUUID } from "node:crypto";
import {
  brands,
  connect,
  envMasterKeyring,
  Vault,
  workspaces,
  type Connection,
} from "@backcast/db";
import { isPublicAddress, PrivateAddressError, replayHttp } from "@backcast/connector-csv";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addLogin, ConnectError, readCredentials, type ConnectDeps } from "../lib/connect.ts";
import { providerSetup } from "../lib/connectors.ts";
import { connectCsv, csvSourceId, readCsv } from "../lib/csv-source.ts";

const A = randomUUID();
const brand = randomUUID();
const LINK = "https://files.example.com/exports/Daily%20spend.csv";
const EURO = "https://files.example.com/exports/kosten.csv";
const setup = providerSetup("csv");
if (!setup) throw new Error("no csv setup");

let header = "Date,Channel,Spend";
// The names resolve to public addresses, unless a test says otherwise.
let resolved = ["93.184.215.14"];
const INNER = "inner.example.net";
const dns = (host: string) => (host === INNER ? ["10.0.0.5"] : resolved);
const ORIGIN = "https://files.example.com";
let status = 200;
let turns = 0;
const seen: (string | null)[] = [];

async function http(req: Request): Promise<Response> {
  // A stand-in for the connector's guarded fetch (its own tests run that on real sockets): a
  // name with an address that isn't public fails at the connection, before anything is sent.
  const host = new URL(req.url).hostname;
  const inner = dns(host).find((a) => !isPublicAddress(a));
  if (inner) {
    throw new TypeError("fetch failed", { cause: new PrivateAddressError(host, inner) });
  }
  seen.push(req.headers.get("authorization"));
  // A file that reads fine twice, then redirects inward: the connect's check is the third read.
  if (req.url === `${ORIGIN}/turns.csv`) {
    turns += 1;
    if (turns > 2) {
      return new Response(null, { status: 302, headers: { location: `https://${INNER}/a.csv` } });
    }
    return new Response("Date,Spend\n2026-12-01,5\n");
  }
  if (req.url === `${ORIGIN}/moved.csv`) {
    return new Response(null, { status: 302, headers: { location: `https://${INNER}/a.csv` } });
  }
  if (req.url === EURO) {
    return new Response('"Datum";"Kanal";"Kosten"\n31.12.2026;"Radio";"1.234,50"\n');
  }
  if (req.url !== LINK) return new Response("not found", { status: 404 });
  const body = [header, "2026-12-01,Radio,1250.50", "2026-12-02,Print,2000", ""].join("\n");
  return new Response(status === 200 ? body : "no", { status });
}

describe.runIf(adminUrl)("connecting a CSV file", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let raw: pg.Client;
  let deps: ConnectDeps;
  let publicLogin: string;
  let tokenLogin: string;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_csv_source");
    conn = connect(db.appUrl, { max: 4 });
    raw = new pg.Client({ connectionString: db.url });
    await raw.connect();
    await conn.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "w", slug: `w-${A.slice(0, 8)}` });
      await tx.insert(brands).values({
        workspaceId: A,
        id: brand,
        name: "brand",
        reportingTimeZone: "Europe/Berlin",
        reportingCurrency: "USD",
      });
    });
    const vault = new Vault(
      envMasterKeyring({
        BACKCAST_MASTER_KEY: randomBytes(32).toString("base64"),
      } as unknown as NodeJS.ProcessEnv),
    );
    deps = {
      db: conn,
      vault,
      workspaceId: A,
      write: (fn) => conn.tenant.withWorkspace(A, fn),
      http: replayHttp(http),
      log: () => {},
      now: () => new Date("2026-12-07T12:00:00Z"),
    };
    publicLogin = await addLogin(deps, setup, {});
    tokenLogin = await addLogin(deps, setup, {
      authorization: "Bearer fixture-file-token",
      origin: ORIGIN,
    });
  });

  afterAll(async () => {
    await raw?.end();
    await conn?.close();
    await db?.drop();
  });

  it("saves a public login and a login with a header as two logins, without a request", async () => {
    expect(publicLogin).not.toBe(tokenLogin);
    expect(await addLogin(deps, setup, {})).toBe(publicLogin);
    expect(seen).toEqual([]);
    const labels = await raw.query("select id, label from logins where provider = 'csv'");
    expect(Object.fromEntries(labels.rows.map((r) => [r.id, r.label]))).toEqual({
      [publicLogin]: "Public CSV files",
      [tokenLogin]: "CSV files on files.example.com",
    });
  });

  it("never sends a login's header to a link on another host", async () => {
    const before = seen.length;
    await expect(
      readCsv(deps, setup, tokenLogin, "https://elsewhere.example.net/a.csv"),
    ).rejects.toThrow("This login's header is only ever sent to https://files.example.com");
    // A link on a public host that redirects to one resolving privately stops at the redirect.
    await expect(readCsv(deps, setup, publicLogin, `${ORIGIN}/moved.csv`)).rejects.toThrow(
      "That link names an address that isn't public.",
    );
    expect(seen.length).toBe(before + 1);
  });

  it("checks the connect's last read of the file as it checks the first", async () => {
    const link = `${ORIGIN}/turns.csv`;
    await readCsv(deps, setup, publicLogin, link);
    const before = seen.length;
    await expect(
      connectCsv(deps, setup, brand, publicLogin, {
        link,
        headers: ["Date", "Spend"],
        mapping: { dateColumn: "Date", roles: { Spend: "number" } },
      }),
    ).rejects.toThrow("That link names an address that isn't public.");
    // The connect's read, then the check's: it stopped at the redirect, before the inner host.
    expect(seen.length).toBe(before + 2);
  });

  it("asks for the header and the host together", async () => {
    expect(() => readCredentials(setup, { authorization: "Bearer fixture" })).toThrow(
      "File host is required with authorization header.",
    );
    expect(() => readCredentials(setup, { origin: "files.example.com" })).toThrow(
      "Authorization header is required with file host.",
    );
    expect(
      readCredentials(setup, { authorization: "Bearer x", origin: "files.example.com/a" }),
    ).toEqual({ authorization: "Bearer x", origin: ORIGIN });
    // Past the form, the connector's schema still refuses a host alone.
    await expect(addLogin(deps, setup, { origin: ORIGIN })).rejects.toThrow("File host");
  });

  it("refuses a public name that resolves to an address on a private network", async () => {
    const before = seen.length;
    for (const address of ["10.0.0.5", "169.254.169.254", "::1", "fd00::5"]) {
      resolved = ["93.184.215.14", address];
      try {
        await expect(readCsv(deps, setup, publicLogin, LINK)).rejects.toThrow(
          "That link names an address that isn't public.",
        );
      } finally {
        resolved = ["93.184.215.14"];
      }
    }
    expect(seen.length).toBe(before);
  });

  it("reads the file's columns and samples, sending the login's header", async () => {
    const read = await readCsv(deps, setup, tokenLogin, LINK);
    expect(read).toMatchObject({
      url: LINK,
      name: "Daily spend.csv",
      options: { dateOrder: "mdy", decimalSeparator: "." },
    });
    expect(read.preview.suggestedDate).toBe("Date");
    expect(read.preview.columns.map((c) => [c.header, c.suggested])).toEqual([
      ["Date", "skip"],
      ["Channel", "text"],
      ["Spend", "number"],
    ]);
    expect(seen.at(-1)).toBe("Bearer fixture-file-token");
  });

  it("says plainly what's wrong with a link, or a file the server refuses", async () => {
    await expect(
      readCsv(deps, setup, publicLogin, "http://files.example.com/a.csv"),
    ).rejects.toThrow("That link must use https.");
    await expect(readCsv(deps, setup, publicLogin, "https://10.0.0.5/a.csv")).rejects.toThrow(
      "That link names an address that isn't public.",
    );
    await expect(
      readCsv(deps, setup, publicLogin, "https://files.example.com/missing.csv"),
    ).rejects.toThrow("Backcast can't read that file: the link returned 404.");
    status = 401;
    try {
      await expect(readCsv(deps, setup, publicLogin, LINK)).rejects.toThrow(
        "That file needs a login",
      );
      // A public file wanting a login doesn't mark the shared login: it still opens other files.
      const login = await raw.query("select status from logins where id = $1", [publicLogin]);
      expect(login.rows[0]?.status).not.toBe("reauth_required");
      status = 403;
      await expect(readCsv(deps, setup, tokenLogin, LINK)).rejects.toThrow(
        "The server won't let this login read that file",
      );
    } finally {
      status = 200;
    }
  });

  it("connects the mapped file, keeping how it writes dates and numbers", async () => {
    const id = await connectCsv(deps, setup, brand, tokenLogin, {
      link: LINK,
      headers: header.split(","),
      mapping: { dateColumn: "Date", roles: { Channel: "text", Spend: "number" } },
    });
    const found = await raw.query(
      "select provider, external_account_id, name, config, account_time_zone from connections where id = $1",
      [id],
    );
    expect(found.rows).toEqual([
      {
        provider: "csv",
        external_account_id: LINK,
        name: "Daily spend.csv",
        config: {
          url: LINK,
          dateOrder: "mdy",
          decimalSeparator: ".",
          dateColumn: "Date",
          dimensions: ["Channel"],
          measures: ["Spend"],
        },
        account_time_zone: "Europe/Berlin",
      },
    ]);
  });

  it("reads a semicolon file as European and saves that with its mapping", async () => {
    const read = await readCsv(deps, setup, publicLogin, EURO);
    expect(read.options).toEqual({ dateOrder: "dmy", decimalSeparator: "," });
    expect(read.preview.suggestedDate).toBe("Datum");
    const id = await connectCsv(deps, setup, brand, publicLogin, {
      link: EURO,
      headers: ["Datum", "Kanal", "Kosten"],
      mapping: { dateColumn: "Datum", roles: { Kanal: "text", Kosten: "number" } },
    });
    const found = await raw.query("select config from connections where id = $1", [id]);
    expect(found.rows[0]?.config).toMatchObject({ dateOrder: "dmy", decimalSeparator: "," });
  });

  it("refuses a mapping made against columns that have changed", async () => {
    const before = (await raw.query("select count(*)::int as n from connections")).rows[0]?.n;
    header = "Date,Channel,Cost";
    try {
      const error = await connectCsv(deps, setup, brand, publicLogin, {
        link: LINK,
        headers: ["Date", "Channel", "Spend"],
        mapping: { dateColumn: "Date", roles: { Channel: "text", Spend: "number" } },
      }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ConnectError);
      expect((error as Error).message).toMatch(/The file's columns changed since you read them/);
    } finally {
      header = "Date,Channel,Spend";
    }
    expect((await raw.query("select count(*)::int as n from connections")).rows[0]?.n).toBe(before);
  });

  it("keeps a long link's connection ID within the column's 200 characters", () => {
    const long = `https://files.example.com/x.csv?sig=${"a".repeat(300)}`;
    const id = csvSourceId(long);
    expect(Array.from(id).length).toBeLessThanOrEqual(200);
    expect(csvSourceId(`${long}b`)).not.toBe(id);
    expect(csvSourceId(LINK)).toBe(LINK);
  });
});
