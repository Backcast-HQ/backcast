// A brand's logo (ADR 0029): set, read and removed only inside its own workspace, shown on the
// brand's summary as its hash, and gone with its brand.
import { createHash, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brandLogos,
  brands,
  connect,
  getBrand,
  getBrandLogo,
  listBrands,
  removeBrandLogo,
  setBrandLogo,
  updateBrand,
  workspaces,
  type BrandLogo,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();

const brand = (workspaceId: string, id: string, name: string) => ({
  workspaceId,
  id,
  name,
  reportingTimeZone: "America/New_York",
  reportingCurrency: "USD",
});

function logo(fill: number): BrandLogo {
  const bytes = Buffer.alloc(64, fill);
  return {
    contentType: "image/png",
    bytes,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    width: 64,
    height: 32,
  };
}

describe.runIf(adminUrl)("brand logos", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_brand_logos");
    conn = connect(db.appUrl, { max: 4 });
    for (const [ws, id, name] of [
      [A, brandA, "Alpha"],
      [B, brandB, "Bravo"],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name, slug: name.toLowerCase() });
        await tx.insert(brands).values(brand(ws, id, `${name} store`));
      });
    }
  });

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("sets, replaces and removes a brand's logo, and its summary carries the hash", async () => {
    const first = logo(1);
    await conn.tenant.withWorkspace(A, (tx) => setBrandLogo(tx, A, brandA, first));
    const read = await conn.tenant.withWorkspace(A, (tx) => getBrandLogo(tx, brandA));
    expect(read).toEqual(first);
    expect((await conn.tenant.withWorkspace(A, (tx) => getBrand(tx, brandA)))?.logo).toBe(
      first.sha256,
    );

    const second = logo(2);
    await conn.tenant.withWorkspace(A, (tx) => setBrandLogo(tx, A, brandA, second));
    const listed = await conn.tenant.withWorkspace(A, (tx) => listBrands(tx));
    expect(listed.find((b) => b.id === brandA)?.logo).toBe(second.sha256);
    // An update's returned summary carries it too.
    const updated = await conn.tenant.withWorkspace(A, (tx) =>
      updateBrand(tx, brandA, { logoBackground: "#16302a" }),
    );
    expect(updated?.logo).toBe(second.sha256);

    expect(await conn.tenant.withWorkspace(A, (tx) => removeBrandLogo(tx, brandA))).toBe(true);
    expect(await conn.tenant.withWorkspace(A, (tx) => removeBrandLogo(tx, brandA))).toBe(false);
    expect(await conn.tenant.withWorkspace(A, (tx) => getBrandLogo(tx, brandA))).toBeNull();
    expect((await conn.tenant.withWorkspace(A, (tx) => getBrand(tx, brandA)))?.logo).toBeNull();
  });

  it("never reads, sets or removes another workspace's logo", async () => {
    const theirs = logo(3);
    await conn.tenant.withWorkspace(B, (tx) => setBrandLogo(tx, B, brandB, theirs));

    // From A, B's logo isn't there to read or remove.
    expect(await conn.tenant.withWorkspace(A, (tx) => getBrandLogo(tx, brandB))).toBeNull();
    expect(await conn.tenant.withWorkspace(A, (tx) => removeBrandLogo(tx, brandB))).toBe(false);
    // Nor can A write one into B, by B's id or for B's brand under its own.
    await expect(
      conn.tenant.withWorkspace(A, (tx) => setBrandLogo(tx, B, brandB, logo(4))),
    ).rejects.toThrow();
    await expect(
      conn.tenant.withWorkspace(A, (tx) => setBrandLogo(tx, A, brandB, logo(4))),
    ).rejects.toThrow();

    expect(await conn.tenant.withWorkspace(B, (tx) => getBrandLogo(tx, brandB))).toEqual(theirs);
  });

  it("goes with its brand", async () => {
    await conn.tenant.withWorkspace(B, (tx) => setBrandLogo(tx, B, brandB, logo(5)));
    await conn.tenant.withWorkspace(B, (tx) => tx.delete(brands).where(eq(brands.id, brandB)));
    const left = await conn.tenant.withWorkspace(B, (tx) => tx.select().from(brandLogos));
    expect(left).toEqual([]);
  });
});
