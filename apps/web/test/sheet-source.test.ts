// Connecting a Google Sheets tab end to end, against a real database and the real Sheets
// connector answering from recordings: signing in saves a login without listing accounts, a link
// reads the tab's columns, and a mapping is checked against the sheet as it is when saved.
import { randomBytes, randomUUID } from "node:crypto";
import { recordedHttp } from "@backcast/connectors-sdk/testing";
import {
  brands,
  connect,
  envMasterKeyring,
  Vault,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addLogin, ConnectError, type ConnectDeps } from "../lib/connect.ts";
import { providerSetup } from "../lib/connectors.ts";
import { connectSheet, readSheet, sheetSourceId } from "../lib/sheet-source.ts";

const A = randomUUID();
const brand = randomUUID();
const ID = "1FixtureSheetAbCdEfGhIjKlMnOpQrStUvWxYz012";
const LINK = `https://docs.google.com/spreadsheets/d/${ID}/edit#gid=0`;
const setup = providerSetup("sheets");
if (!setup) throw new Error("no sheets setup");

const API = `https://sheets.googleapis.com/v4/spreadsheets/${ID}`;
const values = (range: string) =>
  `${API}/values/${encodeURIComponent(range)}` +
  "?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER&majorDimension=ROWS";

let header = ["Date", "Channel", "Spend"];
const rows = () => [header, [46357, "Radio", 1250.5], [46358, "Print", 2000]];
let tabs = [{ properties: { title: "Spend" } }, { properties: { title: "Notes" } }];
let status = 200;

const http = (req: Request) =>
  recordedHttp([
    {
      method: "POST",
      url: "https://oauth2.googleapis.com/token",
      body: { access_token: "fixture-access", expires_in: 3599 },
    },
    { url: "https://openidconnect.googleapis.com/v1/userinfo", body: { sub: "google-user-1" } },
    {
      url: `${API}?fields=${encodeURIComponent("spreadsheetId,properties(title,locale),sheets.properties.title")}`,
      status,
      body:
        status === 200
          ? {
              spreadsheetId: ID,
              properties: { title: "Media plan", locale: "en_US" },
              sheets: tabs,
            }
          : { error: { code: status, message: "The caller does not have permission" } },
    },
    { url: values("'Spend'!1:51"), body: { values: rows() } },
    { url: values("'Spend'"), body: { values: rows() } },
  ])(req);

describe.runIf(adminUrl)("connecting a sheet", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let raw: pg.Client;
  let deps: ConnectDeps;
  let loginId: string;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_sheet_source");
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
      http,
      log: () => {},
      now: () => new Date("2026-12-07T12:00:00Z"),
    };
    loginId = await addLogin(deps, setup, {
      clientId: "fixture-client",
      clientSecret: "fixture-secret",
      refreshToken: "fixture-refresh",
    });
  });

  afterAll(async () => {
    await raw?.end();
    await conn?.close();
    await db?.drop();
  });

  it("reads the linked tab's columns, samples and tabs", async () => {
    const read = await readSheet(deps, setup, loginId, LINK, undefined);
    expect(read).toMatchObject({ spreadsheetId: ID, title: "Media plan", tab: "Spend" });
    expect(read.tabs).toEqual(["Spend", "Notes"]);
    expect(read.preview.suggestedDate).toBe("Date");
    expect(read.preview.columns.map((c) => [c.header, c.suggested])).toEqual([
      // Sheet dates arrive as serial numbers; a dated column is never added up.
      ["Date", "skip"],
      ["Channel", "text"],
      ["Spend", "number"],
    ]);
  });

  it("says plainly what's wrong with a link, or a sheet the login can't open", async () => {
    await expect(
      readSheet(deps, setup, loginId, "https://example.com/x", undefined),
    ).rejects.toThrow("That isn't a Google Sheets link");
    await expect(
      readSheet(
        deps,
        setup,
        loginId,
        "https://docs.google.com/spreadsheets/d/e/2PACX-1vFixturePublishedToken0123456789/pubhtml",
        undefined,
      ),
    ).rejects.toThrow("published-to-the-web link");
    await expect(readSheet(deps, setup, loginId, LINK, "Gone")).rejects.toThrow(
      "That tab isn't in the spreadsheet any more",
    );
    status = 403;
    try {
      await expect(readSheet(deps, setup, loginId, LINK, undefined)).rejects.toThrow(
        "This Google login can't open that spreadsheet",
      );
    } finally {
      status = 200;
    }
  });

  it("connects the mapped tab as its own connection, with the tab in its config", async () => {
    const id = await connectSheet(deps, setup, brand, loginId, {
      link: LINK,
      tab: "Spend",
      headers: header,
      mapping: { dateColumn: "Date", roles: { Channel: "text", Spend: "number" } },
    });
    const found = await raw.query(
      "select external_account_id, name, config, account_time_zone from connections where id = $1",
      [id],
    );
    expect(found.rows).toEqual([
      {
        external_account_id: sheetSourceId(ID, "Spend"),
        name: "Media plan: Spend",
        config: {
          spreadsheetId: ID,
          range: "'Spend'",
          dateColumn: "Date",
          dimensions: ["Channel"],
          measures: ["Spend"],
        },
        // The sheet's days are the brand's: the worker syncs it in the brand's zone.
        account_time_zone: "Europe/Berlin",
      },
    ]);
  });

  it("refuses a mapping made against columns that have changed, or one with no numbers", async () => {
    const before = (await raw.query("select count(*)::int as n from connections")).rows[0]?.n;
    const mapping = { dateColumn: "Date", roles: { Channel: "text", Spend: "number" } } as const;
    header = ["Date", "Channel", "Cost"];
    try {
      await expect(
        connectSheet(deps, setup, brand, loginId, {
          link: LINK,
          tab: "Spend",
          headers: ["Date", "Channel", "Spend"],
          mapping,
        }),
      ).rejects.toThrow("The sheet's columns changed since you read them");
    } finally {
      header = ["Date", "Channel", "Spend"];
    }
    const error = await connectSheet(deps, setup, brand, loginId, {
      link: LINK,
      tab: "Spend",
      headers: header,
      mapping: { dateColumn: "Date", roles: { Channel: "text", Spend: "skip" } },
    }).catch((e) => e);
    expect(error).toBeInstanceOf(ConnectError);
    expect(error.message).toMatch(/Mark at least one column as a number/);
    expect((await raw.query("select count(*)::int as n from connections")).rows[0]?.n).toBe(before);
  });

  it("names a one-tab spreadsheet's connection after the spreadsheet alone", async () => {
    tabs = [{ properties: { title: "Spend" } }];
    try {
      const id = await connectSheet(deps, setup, brand, loginId, {
        link: LINK,
        tab: "Spend",
        headers: header,
        mapping: { dateColumn: "Date", roles: { Spend: "number" } },
      });
      const found = await raw.query("select name from connections where id = $1", [id]);
      expect(found.rows[0]?.name).toBe("Media plan");
    } finally {
      tabs = [{ properties: { title: "Spend" } }, { properties: { title: "Notes" } }];
    }
  });
});
