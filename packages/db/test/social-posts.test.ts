// The Posts tab's post listing (ADR 0052): a connection's posts by publish day in the zone asked
// for, newest first, and its stream cursor, each only within the workspace's own rows.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  connections,
  listSocialPosts,
  socialPosts,
  streamCursor,
  syncState,
  workspaces,
  type Connection,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const conn = { [A]: randomUUID(), [B]: randomUUID() };

describe.runIf(adminUrl)("social post listing", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_social_posts");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug] of [
      [A, "alpha"],
      [B, "bravo"],
    ] as const) {
      const brand = randomUUID();
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: slug,
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: conn[ws] ?? "",
          brandId: brand,
          provider: "instagram",
          externalAccountId: slug,
          name: slug,
        });
        const post = (postId: string, publishedAt: string | null, permalink?: string) => ({
          workspaceId: ws,
          connectionId: conn[ws] ?? "",
          postId,
          accountId: "1",
          title: `${slug} ${postId}`,
          format: "image",
          publishedAt,
          permalink: permalink ?? null,
        });
        await tx
          .insert(socialPosts)
          .values([
            post("m1", "2026-03-02T03:00:00Z"),
            post("m2", "2026-03-05T18:00:00Z", `https://www.instagram.com/p/${slug}/`),
            post("m3", null),
          ]);
        await tx.insert(syncState).values({
          workspaceId: ws,
          connectionId: conn[ws] ?? "",
          stream: "post_snapshots",
          cursor: `{"seededOn":null,"denied":["${slug}"]}`,
        });
      });
    }
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("lists a connection's posts by publish day in the zone asked for, newest first", async () => {
    const posts = await c.tenant.withWorkspace(A, (tx) =>
      listSocialPosts(tx, {
        connectionId: conn[A] ?? "",
        from: "2026-03-01",
        to: "2026-03-05",
        timeZone: "America/Chicago",
      }),
    );
    // m1 is March 1 in Chicago; a post with no publish time is never listed.
    expect(posts.map((p) => [p.postId, p.day, p.caption, p.permalink])).toEqual([
      ["m2", "2026-03-05", "alpha m2", "https://www.instagram.com/p/alpha/"],
      ["m1", "2026-03-01", "alpha m1", null],
    ]);
  });

  it("never reads another workspace's posts or cursor", async () => {
    const posts = await c.tenant.withWorkspace(A, (tx) =>
      listSocialPosts(tx, {
        connectionId: conn[B] ?? "",
        from: "2026-03-01",
        to: "2026-03-31",
        timeZone: "UTC",
      }),
    );
    expect(posts).toEqual([]);
    expect(
      await c.tenant.withWorkspace(A, (tx) => streamCursor(tx, conn[B] ?? "", "post_snapshots")),
    ).toBeNull();
    expect(
      await c.tenant.withWorkspace(A, (tx) => streamCursor(tx, conn[A] ?? "", "post_snapshots")),
    ).toContain("alpha");
  });
});
