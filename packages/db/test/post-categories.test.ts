// Categories set by hand on organic posts (ADR 0052, section 5): the first pick makes the field's
// lookups on post.id, one for each post source the brand has, and puts the rules consulting them
// first; each pick is a logged lookup entry; clearing one removes it; a workspace template field
// and a source without posts are refused; and another workspace's brand can't be touched.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  connections,
  createField,
  handSetKey,
  listBrandFields,
  listBrandLookups,
  listLookupChanges,
  listLookupEntries,
  setPostCategory,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();
const by = null;

describe.runIf(adminUrl)("post categories set by hand", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const set = (category: string | null, over: Record<string, string> = {}) =>
    c.tenant.withWorkspace(A, (tx) =>
      setPostCategory(tx, {
        workspaceId: A,
        brandId: brandA,
        fieldKey: "pillar",
        source: "facebook-pages",
        postId: "1001_2001",
        category,
        by,
        ...over,
      }),
    );
  const entries = (key: string) =>
    c.tenant.withWorkspace(A, async (tx) => {
      const lookup = (await listBrandLookups(tx, brandA)).find((l) => l.key === key);
      return lookup ? listLookupEntries(tx, lookup.id) : null;
    });

  beforeAll(async () => {
    db = await migratedDatabase("backcast_post_categories");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, brand] of [
      [A, "alpha", brandA],
      [B, "bravo", brandB],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: slug,
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        for (const provider of ["facebook-pages", "instagram", "meta-ads"]) {
          await tx.insert(connections).values({
            workspaceId: ws,
            id: randomUUID(),
            brandId: brand,
            provider,
            externalAccountId: `${slug}-${provider}`,
            name: provider,
          });
        }
        await createField(tx, ws, brand, {
          key: "pillar",
          label: "Content pillar",
          rules: [
            {
              when: [{ field: "post.caption", op: "contains", value: "#recipe" }],
              then: { value: "Recipe" },
            },
          ],
          fallback: { value: "Other" },
        });
        await createField(tx, ws, null, {
          key: "hook",
          label: "Hook type",
          rules: [],
          fallback: { value: "None" },
        });
      });
    }
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("makes a lookup on post.id for each post source the brand has, consulted before the rules", async () => {
    await set("Tutorial");
    const lookups = await c.tenant.withWorkspace(A, (tx) => listBrandLookups(tx, brandA));
    expect(lookups.map((l) => [l.key, l.source, l.dimension, l.fallback])).toEqual([
      ["pillar_facebook_pages", "facebook-pages", "post.id", { kind: "none" }],
      ["pillar_instagram", "instagram", "post.id", { kind: "none" }],
    ]);
    const [field] = await c.tenant.withWorkspace(A, async (tx) =>
      (await listBrandFields(tx, brandA)).filter((f) => f.key === "pillar"),
    );
    expect(field?.rules).toEqual([
      {
        when: [{ field: "pillar_facebook_pages", op: "is_set" }],
        then: { field: "pillar_facebook_pages" },
      },
      { when: [{ field: "pillar_instagram", op: "is_set" }], then: { field: "pillar_instagram" } },
      {
        when: [{ field: "post.caption", op: "contains", value: "#recipe" }],
        then: { value: "Recipe" },
      },
    ]);
    expect(await entries("pillar_facebook_pages")).toEqual([
      { key: "1001_2001", value: "Tutorial" },
    ]);
  });

  it("changes and clears a post's pick, each in the lookup's change log, without adding rules again", async () => {
    await set("Recipe");
    expect(await entries("pillar_facebook_pages")).toEqual([{ key: "1001_2001", value: "Recipe" }]);
    await set("Tip", { postId: "1001_2002" });
    await set(null);
    expect(await entries("pillar_facebook_pages")).toEqual([{ key: "1001_2002", value: "Tip" }]);
    const changes = await c.tenant.withWorkspace(A, async (tx) => {
      const lookup = (await listBrandLookups(tx, brandA)).find(
        (l) => l.key === "pillar_facebook_pages",
      );
      return lookup ? listLookupChanges(tx, lookup.id) : [];
    });
    // Made, then four picks.
    expect(changes).toHaveLength(5);
    const [field] = await c.tenant.withWorkspace(A, async (tx) =>
      (await listBrandFields(tx, brandA)).filter((f) => f.key === "pillar"),
    );
    expect(field?.rules).toHaveLength(3);
  });

  it("refuses a workspace template field, a source with no posts, and a field the brand lacks", async () => {
    await expect(set("Question", { fieldKey: "hook" })).rejects.toThrow(/workspace field/);
    await expect(set("Recipe", { source: "meta-ads" })).rejects.toThrow(/no posts/);
    await expect(set("Recipe", { fieldKey: "nope" })).rejects.toThrow(/no field/);
  });

  it("keeps the key within a field key's length", () => {
    expect(handSetKey("a".repeat(63), "facebook-pages")).toHaveLength(63);
    expect(handSetKey("pillar", "youtube")).toBe("pillar_youtube");
    expect(handSetKey("pillar", "linkedin-pages")).toBe("pillar_linkedin_pages");
  });

  it("never reaches another workspace's brand", async () => {
    await expect(
      c.tenant.withWorkspace(B, (tx) =>
        setPostCategory(tx, {
          workspaceId: B,
          brandId: brandA,
          fieldKey: "pillar",
          source: "facebook-pages",
          postId: "1001_2001",
          category: "Hijacked",
          by,
        }),
      ),
    ).rejects.toThrow(/no field/);
    expect(await entries("pillar_facebook_pages")).toEqual([{ key: "1001_2002", value: "Tip" }]);
  });
});
