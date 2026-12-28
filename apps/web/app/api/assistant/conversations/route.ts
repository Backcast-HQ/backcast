// The person's own conversations about one brand, for the assistant's launcher (ADR 0024), and the
// one they opened with `c`. Reads only: RLS shows a person nobody else's conversations, owners'
// included, so a wrong id answers like a missing one.
import { NotAMemberError } from "@backcast/db";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { loadConversations } from "../../../../lib/assistant/panel.ts";
import { getDb } from "../../../../lib/db.ts";
import { currentUser } from "../../../../lib/session.ts";
import { myWorkspaces, ssoMissing } from "../../../../lib/workspace.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const Query = z.object({
  slug: z.string().min(1).max(100),
  brandId: z.uuid(),
  c: z.uuid().optional(),
});

const none = (status: number) =>
  NextResponse.json(
    { error: "No such brand." },
    { status, headers: { "cache-control": "no-store" } },
  );

export async function GET(request: NextRequest) {
  const user = await currentUser();
  if (!user) return none(401);
  const parsed = Query.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) return none(400);
  const { slug, brandId, c } = parsed.data;
  const workspace = (await myWorkspaces(user.id)).find((w) => w.slug === slug);
  // A workspace scheduled for deletion is locked (ADR 0039).
  if (!workspace || workspace.deleteAfter) return none(404);
  // Nor to someone who hasn't been to the identity provider it asks for (ADR 0064).
  if (await ssoMissing(user, workspace)) return none(403);
  try {
    const found = await loadConversations(getDb(), workspace.id, user.id, brandId, c ?? null);
    if (!found) return none(404);
    return NextResponse.json(found, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof NotAMemberError) return none(404);
    throw error;
  }
}
