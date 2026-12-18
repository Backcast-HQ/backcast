// A workspace's own platform apps: sealed at rest, never listed with their secret, opened only in
// their own workspace and for their own kind, and invisible to every other workspace.
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addPlatformApp,
  connect,
  envMasterKeyring,
  listPlatformApps,
  memberships,
  openPlatformApp,
  removePlatformApp,
  updatePlatformApp,
  users,
  Vault,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const user = randomUUID();
const SECRET = "not-a-real-secret-" + randomUUID();

describe.runIf(adminUrl)("platform apps", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let vault: Vault;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_platform_apps");
    conn = connect(db.appUrl, { max: 4 });
    vault = new Vault(
      envMasterKeyring({ BACKCAST_MASTER_KEY: randomBytes(32).toString("base64") }),
    );
    await conn.tenant.withUser(user, (tx) =>
      tx.insert(users).values({ id: user, email: "owner@example.com" }),
    );
    for (const [ws, slug] of [
      [A, "alpha"],
      [B, "bravo"],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(memberships).values({ workspaceId: ws, userId: user, role: "owner" });
      });
    }
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  const add = (ws: string, app: Parameters<typeof addPlatformApp>[3]) =>
    conn.tenant.withWorkspace(ws, (tx) => addPlatformApp(tx, vault, ws, app));

  it("seals the secret, lists without it, and opens it for its own kind", async () => {
    const added = await add(A, {
      kind: "shopify",
      label: "Agency app",
      clientId: "client-1",
      secret: SECRET,
      createdBy: user,
    });
    if (!added.ok) throw new Error("not added");

    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    try {
      const { rows } = await admin.query<{ sealed: string }>(
        "select sealed from platform_apps where id = $1",
        [added.id],
      );
      expect(rows[0]?.sealed).toMatch(/^tv1\./);
      expect(rows[0]?.sealed).not.toContain(SECRET);
    } finally {
      await admin.end();
    }

    const listed = await conn.tenant.withWorkspace(A, (tx) => listPlatformApps(tx, "shopify"));
    expect(listed).toEqual([
      expect.objectContaining({ id: added.id, label: "Agency app", clientId: "client-1" }),
    ]);
    expect(JSON.stringify(listed)).not.toContain(SECRET);

    const opened = await conn.tenant.withWorkspace(A, (tx) =>
      openPlatformApp(tx, vault, added.id, "shopify"),
    );
    expect(opened?.secret).toBe(SECRET);
    // Asked for as another kind, it isn't there.
    expect(
      await conn.tenant.withWorkspace(A, (tx) => openPlatformApp(tx, vault, added.id, "meta")),
    ).toBeNull();
  });

  it("refuses the same app twice", async () => {
    const again = await add(A, {
      kind: "shopify",
      label: "Same app",
      clientId: "client-1",
      secret: "other",
      createdBy: user,
    });
    expect(again).toEqual({ ok: false, reason: "duplicate" });
    // The same client id is a different app on another platform.
    expect(
      (
        await add(A, {
          kind: "meta",
          label: "M",
          clientId: "client-1",
          secret: "s",
          createdBy: user,
        })
      ).ok,
    ).toBe(true);
  });

  it("refuses an app without a client id, and a Google Ads developer token (retired, 0069)", async () => {
    type NewApp = Parameters<typeof addPlatformApp>[3];
    await expect(
      add(A, {
        kind: "meta",
        label: "M2",
        clientId: null as unknown as string,
        secret: "s",
        createdBy: user,
      }),
    ).rejects.toThrow();
    for (const clientId of [null, "x"]) {
      await expect(
        add(A, {
          kind: "google-ads",
          label: "T",
          clientId,
          secret: "t",
          createdBy: user,
        } as unknown as NewApp),
      ).rejects.toThrow();
    }
  });

  it("renames an app, and replaces its secret only when given one", async () => {
    const added = await add(A, {
      kind: "google",
      label: "Before",
      clientId: "rename-client.apps.example",
      secret: "secret-1",
      createdBy: user,
    });
    if (!added.ok) throw new Error("not added");
    const open = () =>
      conn.tenant.withWorkspace(A, (tx) => openPlatformApp(tx, vault, added.id, "google"));
    expect(
      await conn.tenant.withWorkspace(A, (tx) =>
        updatePlatformApp(tx, vault, added.id, { label: "After" }),
      ),
    ).toBe(true);
    expect(await open()).toMatchObject({ label: "After", secret: "secret-1" });
    await conn.tenant.withWorkspace(A, (tx) =>
      updatePlatformApp(tx, vault, added.id, { label: "After", secret: "secret-2" }),
    );
    expect(await open()).toMatchObject({ label: "After", secret: "secret-2" });
    await conn.tenant.withWorkspace(A, (tx) => removePlatformApp(tx, added.id));
  });

  it("keeps a TikTok app to its own kind and workspace", async () => {
    const added = await add(A, {
      kind: "tiktok",
      label: "Agency TikTok app",
      clientId: "7000000000000000001",
      secret: SECRET,
      createdBy: user,
    });
    if (!added.ok) throw new Error("not added");
    expect(
      (await conn.tenant.withWorkspace(A, (tx) => openPlatformApp(tx, vault, added.id, "tiktok")))
        ?.secret,
    ).toBe(SECRET);
    expect(
      await conn.tenant.withWorkspace(A, (tx) => openPlatformApp(tx, vault, added.id, "meta")),
    ).toBeNull();
    expect(
      await conn.tenant.withWorkspace(B, (tx) => openPlatformApp(tx, vault, added.id, "tiktok")),
    ).toBeNull();
    expect(await conn.tenant.withWorkspace(B, (tx) => listPlatformApps(tx, "tiktok"))).toEqual([]);
    await conn.tenant.withWorkspace(A, (tx) => removePlatformApp(tx, added.id));
  });

  it("keeps an AdRoll app to its own kind and workspace", async () => {
    const added = await add(A, {
      kind: "adroll",
      label: "Agency AdRoll app",
      clientId: "adroll-client-not-real",
      secret: SECRET,
      createdBy: user,
    });
    if (!added.ok) throw new Error("not added");
    expect(
      (await conn.tenant.withWorkspace(A, (tx) => openPlatformApp(tx, vault, added.id, "adroll")))
        ?.secret,
    ).toBe(SECRET);
    expect(
      await conn.tenant.withWorkspace(A, (tx) => openPlatformApp(tx, vault, added.id, "criteo")),
    ).toBeNull();
    expect(
      await conn.tenant.withWorkspace(B, (tx) => openPlatformApp(tx, vault, added.id, "adroll")),
    ).toBeNull();
    expect(await conn.tenant.withWorkspace(B, (tx) => listPlatformApps(tx, "adroll"))).toEqual([]);
    await conn.tenant.withWorkspace(A, (tx) => removePlatformApp(tx, added.id));
  });

  it("keeps a Criteo app to its own kind and workspace", async () => {
    const added = await add(A, {
      kind: "criteo",
      label: "Agency Criteo app",
      clientId: "criteo-client-not-real",
      secret: SECRET,
      createdBy: user,
    });
    if (!added.ok) throw new Error("not added");
    expect(
      (await conn.tenant.withWorkspace(A, (tx) => openPlatformApp(tx, vault, added.id, "criteo")))
        ?.secret,
    ).toBe(SECRET);
    expect(
      await conn.tenant.withWorkspace(A, (tx) => openPlatformApp(tx, vault, added.id, "reddit")),
    ).toBeNull();
    expect(
      await conn.tenant.withWorkspace(B, (tx) => openPlatformApp(tx, vault, added.id, "criteo")),
    ).toBeNull();
    expect(await conn.tenant.withWorkspace(B, (tx) => listPlatformApps(tx, "criteo"))).toEqual([]);
    await conn.tenant.withWorkspace(A, (tx) => removePlatformApp(tx, added.id));
  });

  it("keeps a Reddit app to its own kind and workspace", async () => {
    const added = await add(A, {
      kind: "reddit",
      label: "Agency Reddit app",
      clientId: "reddit-client-not-real",
      secret: SECRET,
      createdBy: user,
    });
    if (!added.ok) throw new Error("not added");
    expect(
      (await conn.tenant.withWorkspace(A, (tx) => openPlatformApp(tx, vault, added.id, "reddit")))
        ?.secret,
    ).toBe(SECRET);
    expect(
      await conn.tenant.withWorkspace(A, (tx) => openPlatformApp(tx, vault, added.id, "snapchat")),
    ).toBeNull();
    expect(
      await conn.tenant.withWorkspace(B, (tx) => openPlatformApp(tx, vault, added.id, "reddit")),
    ).toBeNull();
    expect(await conn.tenant.withWorkspace(B, (tx) => listPlatformApps(tx, "reddit"))).toEqual([]);
    await conn.tenant.withWorkspace(A, (tx) => removePlatformApp(tx, added.id));
  });

  it("keeps a Snapchat app to its own kind and workspace", async () => {
    const added = await add(A, {
      kind: "snapchat",
      label: "Agency Snapchat app",
      clientId: "00000000-0000-4000-8000-0000000005a9",
      secret: SECRET,
      createdBy: user,
    });
    if (!added.ok) throw new Error("not added");
    expect(
      (await conn.tenant.withWorkspace(A, (tx) => openPlatformApp(tx, vault, added.id, "snapchat")))
        ?.secret,
    ).toBe(SECRET);
    expect(
      await conn.tenant.withWorkspace(A, (tx) => openPlatformApp(tx, vault, added.id, "pinterest")),
    ).toBeNull();
    expect(
      await conn.tenant.withWorkspace(B, (tx) => openPlatformApp(tx, vault, added.id, "snapchat")),
    ).toBeNull();
    expect(await conn.tenant.withWorkspace(B, (tx) => listPlatformApps(tx, "snapchat"))).toEqual(
      [],
    );
    await conn.tenant.withWorkspace(A, (tx) => removePlatformApp(tx, added.id));
  });

  it("keeps an Amazon app to its own kind and workspace", async () => {
    const added = await add(A, {
      kind: "amazon",
      label: "Agency Login with Amazon client",
      clientId: "amzn1.application-oa2-client.00000000000000000000000000000000",
      secret: SECRET,
      createdBy: user,
    });
    if (!added.ok) throw new Error("not added");
    expect(
      (await conn.tenant.withWorkspace(A, (tx) => openPlatformApp(tx, vault, added.id, "amazon")))
        ?.secret,
    ).toBe(SECRET);
    expect(
      await conn.tenant.withWorkspace(A, (tx) => openPlatformApp(tx, vault, added.id, "snapchat")),
    ).toBeNull();
    expect(
      await conn.tenant.withWorkspace(B, (tx) => openPlatformApp(tx, vault, added.id, "amazon")),
    ).toBeNull();
    expect(await conn.tenant.withWorkspace(B, (tx) => listPlatformApps(tx, "amazon"))).toEqual([]);
    await conn.tenant.withWorkspace(A, (tx) => removePlatformApp(tx, added.id));
  });

  it("keeps a Pinterest app to its own kind and workspace", async () => {
    const added = await add(A, {
      kind: "pinterest",
      label: "Agency Pinterest app",
      clientId: "1500001",
      secret: SECRET,
      createdBy: user,
    });
    if (!added.ok) throw new Error("not added");
    expect(
      (
        await conn.tenant.withWorkspace(A, (tx) =>
          openPlatformApp(tx, vault, added.id, "pinterest"),
        )
      )?.secret,
    ).toBe(SECRET);
    expect(
      await conn.tenant.withWorkspace(A, (tx) => openPlatformApp(tx, vault, added.id, "tiktok")),
    ).toBeNull();
    expect(
      await conn.tenant.withWorkspace(B, (tx) => openPlatformApp(tx, vault, added.id, "pinterest")),
    ).toBeNull();
    expect(await conn.tenant.withWorkspace(B, (tx) => listPlatformApps(tx, "pinterest"))).toEqual(
      [],
    );
    await conn.tenant.withWorkspace(A, (tx) => removePlatformApp(tx, added.id));
  });

  it("keeps each workspace's apps to itself", async () => {
    const [mine] = await conn.tenant.withWorkspace(A, (tx) => listPlatformApps(tx, "shopify"));
    if (!mine) throw new Error("no app");
    // B can't rename A's app or replace its secret.
    expect(
      await conn.tenant.withWorkspace(B, (tx) =>
        updatePlatformApp(tx, vault, mine.id, { label: "taken", secret: "theirs" }),
      ),
    ).toBe(false);
    // B can't list, open or remove A's app.
    expect(await conn.tenant.withWorkspace(B, (tx) => listPlatformApps(tx))).toEqual([]);
    expect(
      await conn.tenant.withWorkspace(B, (tx) => openPlatformApp(tx, vault, mine.id, "shopify")),
    ).toBeNull();
    expect(await conn.tenant.withWorkspace(B, (tx) => removePlatformApp(tx, mine.id))).toBe(false);
    // B can add the same app for itself.
    expect(
      (
        await add(B, {
          kind: "shopify",
          label: "B",
          clientId: "client-1",
          secret: "s",
          createdBy: user,
        })
      ).ok,
    ).toBe(true);
    // A can't write a row into B.
    await expect(
      conn.tenant.withWorkspace(A, (tx) =>
        addPlatformApp(tx, vault, B, {
          kind: "meta",
          label: "Z",
          clientId: "z",
          secret: "s",
          createdBy: user,
        }),
      ),
    ).rejects.toThrow();
    // A's own remove works, and the app is gone.
    expect(await conn.tenant.withWorkspace(A, (tx) => removePlatformApp(tx, mine.id))).toBe(true);
    expect(
      await conn.tenant.withWorkspace(A, (tx) => openPlatformApp(tx, vault, mine.id, "shopify")),
    ).toBeNull();
  });
});
