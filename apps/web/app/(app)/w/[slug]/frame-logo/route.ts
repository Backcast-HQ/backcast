import { clientFrame } from "../../../../../lib/frame.ts";
import { imageResponse, noLogo } from "../../../../../lib/logo-response.ts";
import { requireWorkspace } from "../../../../../lib/workspace.ts";

/** The logo of the host's frame around the app as a client sees it (ADR 0063), for its members. */
export async function GET(_request: Request, { params }: RouteContext<"/w/[slug]/frame-logo">) {
  const { workspace } = await requireWorkspace((await params).slug);
  const frame = await clientFrame(workspace.id, workspace.slug);
  return frame?.logo ? imageResponse(frame.logo, "private, max-age=300") : noLogo();
}
